/**
 * scan-ops 执行入口。
 * 登录后遍历 init 生成的页面，调用 LLM 或规则识别基础元素，
 * 并保守合并到现有 .page.ts / .ops.ts 中。
 * 支持模板详情页 tab（testCase.templateName，先开详情再点 tab）与
 * 页面类型化提示词（testCase.scanProfile，ruleTableCrud 时引导式多趟扫描抽屉/表单）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test, type Page } from '../../fixtures';
import { loadLoginEnv } from '../utils/env';
import { performLogin } from '../utils/login';
import { clickMenuItemByText, waitForContentLoaded } from '../utils/menu';
import { clickTabByText } from '../utils/tab-explorer';
import { extractDomInfo } from '../utils/dom-extractor';
import { buildScanOpsPrompt, type ScanOpsProfile } from '../prompt/scan-ops/scan-ops.prompt';
import { recognizeByRules } from '../utils/scan-ops-rule-engine';
import { mergePageEntity, mergeOps } from '../utils/scan-ops-merger';
import { openTemplateDetailByName } from '../utils/template-detail';
import type { DomInfo } from '../utils/dom-extractor';
import type { ScanOpsFormResult, ScanOpsResult } from '../utils/scan-ops.types';
import { HumanMessage } from '@langchain/core/messages';
import { createChatModel } from '../llm/chat-model';

interface ScanTarget {
    moduleKey: string;
    moduleTitle: string;
    pageKey: string;
    pageTitle: string;
    menuPath: string[];
    /** 模板详情页 tab：详情所属模板名（先按名打开详情再点 tab）。 */
    templateName?: string;
    /** 提示词 profile（默认 basic；ruleTableCrud 触发引导式多趟扫描）。 */
    scanProfile?: string;
}

/** 表单摘要等扫描副产物输出目录（gitignored）。 */
const LOGS_DIR = path.resolve(process.cwd(), 'logs');

/** 递归收集 config 目录（含按模块划分的子目录）下的 *.config.json 文件路径。 */
function listConfigFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    const files: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...listConfigFiles(full));
        } else if (entry.name.endsWith('.config.json') && entry.name !== 'main.config.json') {
            files.push(full);
        }
    }
    return files;
}

function loadScanTargets(demoRoot: string, moduleFilter?: string, targetFilter?: string): ScanTarget[] {
    const configDir = path.join(demoRoot, 'config');
    const targets: ScanTarget[] = [];

    for (const configPath of listConfigFiles(configDir)) {
        const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
        // 统一三段式：metadata 承载模块标识，data.testCases 承载用例集合；
        // 仅收集带 menuPath 的页面导航类用例（模板/条件类用例无 menuPath，自动跳过）
        const moduleKey = config.metadata?.moduleKey;
        const moduleTitle = config.metadata?.module;
        if (!moduleKey) continue;

        if (moduleFilter && moduleKey !== moduleFilter) continue;

        for (const testCase of config.data?.testCases ?? []) {
            if (!Array.isArray(testCase.menuPath)) continue;
            if (targetFilter && testCase.id !== targetFilter) continue;
            targets.push({
                moduleKey,
                moduleTitle,
                pageKey: testCase.id,
                pageTitle: testCase.name,
                menuPath: testCase.menuPath,
                templateName: typeof testCase.templateName === 'string' ? testCase.templateName : undefined,
                scanProfile: typeof testCase.scanProfile === 'string' ? testCase.scanProfile : undefined,
            });
        }
    }

    return targets;
}

function createLLM() {
    return createChatModel(process.env.AGENT_LLM_PROVIDER as 'claude' | 'kimi' | undefined, getScanMaxTokens());
}

/** 读取 scan-ops LLM 调用的最大输出 token 数，默认 100K。 */
function getScanMaxTokens(): number {
    const raw = process.env.AGENT_SCAN_MAX_TOKENS ?? '100000';
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 100000;
}

/** 解析 LLM 输出中的 JSON（容忍 ```json 代码块包裹）。 */
function parseJsonBlock<T>(raw: string, kind: string): T {
    const match = raw.match(/```json\s*([\s\S]*?)\s*```/);
    const jsonText = match ? match[1].trim() : raw.trim();
    try {
        return JSON.parse(jsonText) as T;
    } catch {
        throw new Error(`${kind} LLM 输出解析失败：${raw.slice(0, 200)}`);
    }
}

async function recognizeByLLM(dom: DomInfo, className: string, profile: ScanOpsProfile = 'basic'): Promise<ScanOpsResult> {
    const llm = createLLM();
    const prompt = buildScanOpsPrompt(dom, className, profile);
    const raw = String((await llm.invoke([new HumanMessage(prompt)])).text);
    const parsed = parseJsonBlock<ScanOpsResult>(raw, 'scan-ops');
    return normalizeOpsClassName(parsed, className);
}

/** 将 LLM 生成的 ops 函数体中的页面实体类名统一替换为正确类名。 */
function normalizeOpsClassName(result: ScanOpsResult, className: string): ScanOpsResult {
    const classNameRegex = /new\s+[\w一-龥]+Page\s*\(\s*page\s*\)/g;
    return {
        pageLocators: result.pageLocators,
        opsFunctions: result.opsFunctions.map((fn) => ({
            ...fn,
            body: fn.body.replace(classNameRegex, `new ${className}(page)`),
        })),
    };
}

/** 把一趟识别结果合并进 page/ops 文件（先读最新内容再合并，支持多趟叠加）。 */
function mergeIntoFiles(pageFile: string, opsFile: string, result: ScanOpsResult, className: string): void {
    const newPageTs = mergePageEntity(fs.readFileSync(pageFile, 'utf-8'), result, className);
    fs.writeFileSync(pageFile, newPageTs);
    const newOpsTs = mergeOps(fs.readFileSync(opsFile, 'utf-8'), result, className);
    fs.writeFileSync(opsFile, newOpsTs);
}

/** 点首行「设置」打开抽屉，成功返回 true（无入口/打不开返回 false）。 */
async function openFirstRowSettingsDrawer(page: Page, pageKey: string): Promise<boolean> {
    try {
        const settingsLink = page
            .locator(
                '.ant-tabs-tabpane-active .ant-table-tbody tr.ant-table-row a, .ant-tabs-tabpane-active .ant-table-tbody tr.ant-table-row button'
            )
            .filter({ hasText: /^设置$/ })
            .first();
        if (!(await settingsLink.isVisible({ timeout: 5_000 }).catch(() => false))) {
            console.log(`[scan-ops] 交互趟-抽屉：${pageKey} 首行无「设置」入口，跳过`);
            return false;
        }
        await settingsLink.click({ timeout: 5_000 });
        const drawer = page.locator('.ant-drawer-open .ant-drawer, .ant-drawer-right:not(.ant-drawer-hidden)').last();
        await drawer.waitFor({ state: 'visible', timeout: 8_000 });
        await page.waitForTimeout(1_000);
        return true;
    } catch (error) {
        console.log(`[scan-ops] 交互趟-抽屉打开失败：${(error as Error).message.slice(0, 120)}`);
        return false;
    }
}

/** 确定性抽取可见弹窗的表单字段（撞库探查路数：DOM 直抽，不走 LLM——LLM 曾张冠李戴）。 */
async function dumpVisibleModalForm(page: Page): Promise<ScanOpsFormResult> {
    return page.evaluate(() => {
        const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
        const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap:not(.ant-modal-hidden)'));
        const modal = wraps[wraps.length - 1];
        if (!modal) return { formFields: [] };
        const formFields = Array.from(modal.querySelectorAll('.ant-form-item')).map((item) => {
            const input = item.querySelector('input');
            const kind = item.querySelector('textarea')
                ? 'textarea'
                : item.querySelector('.ant-input-number')
                  ? 'inputNumber'
                  : input
                    ? 'input'
                    : item.querySelector('.ant-select')
                      ? 'select'
                      : item.querySelector('.ant-switch')
                        ? 'switch'
                        : item.querySelector('.ant-checkbox')
                          ? 'checkbox'
                          : item.querySelector('.ant-radio')
                            ? 'radio'
                            : 'other';
            return {
                label: text(item.querySelector('label, .ant-form-item-label')) || '(无label)',
                kind: kind as ScanOpsFormResult['formFields'][number]['kind'],
                ...(input?.id ? { id: input.id } : {}),
                ...(item.querySelector('.ant-form-item-required') ? { required: true } : {}),
            };
        });
        return { formFields };
    });
}

/** 确定性抽取抽屉结构（标题/表格列头/按钮/链接），落 logs 供人工确认。 */
async function dumpDrawerStructure(page: Page): Promise<unknown> {
    return page.evaluate(() => {
        const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
        const drawers = Array.from(
            document.querySelectorAll('.ant-drawer-open .ant-drawer, .ant-drawer-right:not(.ant-drawer-hidden)')
        );
        const drawer = drawers[drawers.length - 1];
        if (!drawer) return { note: '无可见抽屉' };
        const tables = Array.from(drawer.querySelectorAll('.ant-table')).map((tb) => ({
            columns: Array.from(tb.querySelectorAll('.ant-table-thead th')).map((th) => text(th)),
            rowCount: tb.querySelectorAll('.ant-table-tbody tr.ant-table-row').length,
        }));
        const uniq = (arr: string[]) => [...new Set(arr)].filter(Boolean);
        return {
            title: text(drawer.querySelector('.ant-drawer-title')),
            tables,
            buttons: uniq(Array.from(drawer.querySelectorAll('button')).map((b) => text(b))),
            links: uniq(Array.from(drawer.querySelectorAll('a')).map((a) => text(a))),
        };
    });
}

/** 点「添加」开弹窗 → 确定性表单 dump → 落 logs/（不提交，取消关闭）。
 *  添加入口可能是 button 或 a；抽屉内没有时回退到页面级「添加」按钮。 */
async function extractRuleFormToLogs(page: Page, pageKey: string): Promise<void> {
    const drawer = page.locator('.ant-drawer-open .ant-drawer, .ant-drawer-right:not(.ant-drawer-hidden)').last();
    let addEntry = drawer
        .locator('button, a')
        .filter({ hasText: /添加|新增/ })
        .first();
    let fromPageLevel = false;
    if (!(await addEntry.isVisible({ timeout: 3_000 }).catch(() => false))) {
        // 回退：页面级「添加」按钮（规则可能直接在 tab 表格上新增，不经抽屉）
        addEntry = page
            .locator('.ant-tabs-tabpane-active button, .ant-tabs-tabpane-active a')
            .filter({ hasText: /添加|新增/ })
            .first();
        fromPageLevel = true;
    }
    if (!(await addEntry.isVisible({ timeout: 2_000 }).catch(() => false))) {
        console.log('[scan-ops] 交互趟-表单：抽屉与页面均无「添加」入口，跳过');
        return;
    }
    if (fromPageLevel) {
        console.log('[scan-ops] 交互趟-表单：抽屉内无「添加」，改用页面级添加入口');
    }
    await addEntry.click({ timeout: 5_000 });
    const modal = page.locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal').last();
    await modal.waitFor({ state: 'visible', timeout: 8_000 });
    await page.waitForTimeout(800);

    const form = await dumpVisibleModalForm(page);
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    const outFile = path.join(LOGS_DIR, `scan-ops-form-${pageKey}.json`);
    fs.writeFileSync(outFile, JSON.stringify(form, null, 2), 'utf-8');
    console.log(`[scan-ops] 交互趟-表单：字段数=${form.formFields.length} → ${outFile}`);

    // 取消关闭弹窗（不提交）
    const cancel = modal.getByRole('button', { name: /取消/ }).first();
    if (await cancel.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await cancel.click({ timeout: 3_000 });
    } else {
        await modal.locator('.ant-modal-close').first().click({ timeout: 3_000 }).catch(() => undefined);
    }
    await page.waitForTimeout(300);
}

/** ruleTableCrud 引导式交互趟（全确定性，不走 LLM）：首行设置抽屉 → 抽屉结构 dump → 添加弹窗表单 dump。
 *  注意：无设置抽屉时表单趟仍要执行（如数据脱敏：平铺规则表 + 页面级「添加」弹窗）。 */
async function runGuidedPasses(page: Page, target: ScanTarget) {
    // 趟 2：首行「设置」开抽屉 → 抽屉结构 dump → logs/
    const drawerOpened = await openFirstRowSettingsDrawer(page, target.pageKey);
    if (drawerOpened) {
        try {
            const drawerDump = await dumpDrawerStructure(page);
            fs.mkdirSync(LOGS_DIR, { recursive: true });
            const outFile = path.join(LOGS_DIR, `scan-ops-drawer-${target.pageKey}.json`);
            fs.writeFileSync(outFile, JSON.stringify(drawerDump, null, 2), 'utf-8');
            console.log(`[scan-ops] 交互趟-抽屉：结构 → ${outFile}`);
        } catch (error) {
            console.log(`[scan-ops] 交互趟-抽屉失败：${(error as Error).message.slice(0, 120)}`);
        }
    }

    // 趟 3：「添加」开弹窗 → 表单字段 dump → logs/（抽屉内添加优先，页面级添加回退）
    try {
        await extractRuleFormToLogs(page, target.pageKey);
    } catch (error) {
        console.log(`[scan-ops] 交互趟-表单失败：${(error as Error).message.slice(0, 120)}`);
    }

    if (drawerOpened) {
        // 关闭抽屉，恢复页面状态
        const closeBtn = page
            .locator('.ant-drawer-open .ant-drawer-close, .ant-drawer-right:not(.ant-drawer-hidden) .ant-drawer-close')
            .last();
        await closeBtn.click({ timeout: 3_000 }).catch(() => page.keyboard.press('Escape').catch(() => undefined));
    }
}

test('scan-ops 补充基础页面元素', async ({ page }) => {
    test.setTimeout(600_000);

    const demoRoot = path.resolve(
        process.cwd(),
        process.env.AGENT_DEMO_ROOT ?? 'demo-apps/default-demo'
    );
    const moduleFilter = process.env.AGENT_SCAN_MODULE;
    const targetFilter = process.env.AGENT_SCAN_TARGET;
    // 识别模式默认 rule（用户 2026-07-22 定：LLM 产物质量不稳定——幻觉 getter/张冠李戴，
    // 确定性脚本实测更准，同撞库探查路数）；需 LLM 时 AGENT_SCAN_MODE=llm 或 --mode llm
    const mode = process.env.AGENT_SCAN_MODE ?? 'rule';

    if (!fs.existsSync(demoRoot)) {
        throw new Error(`未找到 init 产物目录：${demoRoot}，请先运行 init`);
    }

    const envFile = process.env.ENV_FILE || 'login.env';
    const env = loadLoginEnv(path.resolve(process.cwd(), envFile));
    await page.goto(env.baseUrl);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await performLogin(page, env);

    const targets = loadScanTargets(demoRoot, moduleFilter, targetFilter);
    console.log(`[scan-ops] 待扫描页面数：${targets.length}，模式：${mode}`);

    let successCount = 0;
    let skipCount = 0;

    for (const target of targets) {
        try {
            console.log(`[scan-ops] 扫描：${target.menuPath.join(' → ')}`);

            const isTab = target.menuPath.length > 2;
            let navigated = false;
            if (isTab) {
                // Tab 页：先进入父页面，再点击 Tab 标签
                const parentTitle = target.menuPath[target.menuPath.length - 2];
                const parentMenuPath = target.menuPath.slice(0, -1);
                const parentParents = parentMenuPath.slice(0, -1);
                navigated = await clickMenuItemByText(page, parentTitle, parentParents);
                if (navigated) {
                    await waitForContentLoaded(page);
                    // 模板详情页 tab：先按名打开模板详情（方案 a），再点 tab
                    if (target.templateName) {
                        const detailOpened = await openTemplateDetailByName(page, target.templateName);
                        if (!detailOpened) {
                            console.log(`[scan-ops] 模板详情打开失败（${target.templateName}），跳过：${target.pageTitle}`);
                            skipCount++;
                            continue;
                        }
                        await waitForContentLoaded(page);
                    }
                    const tabClicked = await clickTabByText(page, target.pageTitle);
                    if (!tabClicked) {
                        console.log(`[scan-ops] Tab 点击失败，跳过：${target.pageTitle}`);
                        skipCount++;
                        continue;
                    }
                    // 点击后校验激活 tab 真的是目标（clickTabByText 无校验，抽到错 tab 的教训）
                    const activeTab = (
                        (await page.locator('.ant-tabs-tab-active').first().textContent().catch(() => '')) ?? ''
                    ).trim();
                    if (!activeTab.includes(target.pageTitle)) {
                        console.log(`[scan-ops] 激活 tab 校验失败：期望「${target.pageTitle}」，实际「${activeTab}」，跳过`);
                        skipCount++;
                        continue;
                    }
                }
            } else {
                navigated = await clickMenuItemByText(page, target.pageTitle, target.menuPath.slice(0, -1));
            }

            if (!navigated) {
                console.log(`[scan-ops] 菜单导航失败，跳过：${target.pageTitle}`);
                skipCount++;
                continue;
            }

            await waitForContentLoaded(page);
            // 只抽当前视图 DOM（不用 extractDomWithTabs——它会遍历点击所有 tab 并停
            // 在最后一个个，导致后续交互趟在错误的 tab 上执行，已踩坑：表单抽到扫描防护）
            const dom = await extractDomInfo(page);
            console.log(`[scan-ops] 提取元素数：${dom.elements.length}`);

            const className = toPascalCase(target.moduleKey) + toPascalCase(target.pageKey) + 'Page';
            const profile: ScanOpsProfile = target.scanProfile === 'ruleTableCrud' ? 'ruleTableCrud' : 'basic';
            const result: ScanOpsResult =
                mode === 'rule' ? recognizeByRules(dom, className) : await recognizeByLLM(dom, className, profile);

            const pageDir = path.join(demoRoot, 'modules', target.moduleKey, target.pageKey);
            const pageFile = path.join(pageDir, `${target.pageKey}.page.ts`);
            const opsFile = path.join(pageDir, `${target.pageKey}.ops.ts`);

            if (!fs.existsSync(pageFile) || !fs.existsSync(opsFile)) {
                console.log(`[scan-ops] 文件不存在，跳过：${target.pageKey}`);
                skipCount++;
                continue;
            }

            mergeIntoFiles(pageFile, opsFile, result, className);

            console.log(`[scan-ops] 已更新：${target.pageKey}`);
            successCount++;

            // ruleTableCrud：引导式交互趟（抽屉 + 添加弹窗表单，全确定性 DOM dump，两种模式都执行）
            if (target.scanProfile === 'ruleTableCrud') {
                await runGuidedPasses(page, target);
            }
        } catch (error) {
            console.error(`[scan-ops] 处理失败：${target.pageTitle}`, (error as Error).message);
            skipCount++;
        }
    }

    console.log(`[scan-ops] 完成：成功 ${successCount} 页，跳过 ${skipCount} 页`);
});

function toPascalCase(input: string): string {
    return input
        .split('-')
        .map((s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase())
        .join('');
}
