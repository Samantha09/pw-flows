/**
 * 批量页面侦察（Batch Scout）。
 * 独立可运行的 Playwright 脚本模块：登录一次，批量遍历菜单/Tab，
 * 把每个目标页面的结构化 DOM JSON 写入指定文件。
 */
import { chromium, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { loadAgentConfig, getConfigValue, type AgentConfig } from '../config/agent-config';

export interface ScoutTarget {
    title: string;
    url: string;
    menuPath?: string[];
    parentUrl?: string;
    parentTitle?: string;
    isTab?: boolean;
    outputFile: string;
}

export interface ScoutConfig {
    baseUrl: string;
    username: string;
    password: string;
    ignoreHttpsErrors: boolean;
    targets: ScoutTarget[];
}

export interface DomElementInfo {
    tag: string;
    role?: string;
    ariaLabel?: string;
    placeholder?: string;
    text?: string;
    class?: string;
    dataTestid?: string;
    id?: string;
    name?: string;
    type?: string;
    href?: string;
    visible: boolean;
    isGlobalNav: boolean;
}

export interface TabDomInfo {
    title: string;
    elements: DomElementInfo[];
}

export interface DomInfo {
    url: string;
    title: string;
    elements: DomElementInfo[];
    tabs: TabDomInfo[];
}

async function performLogin(page: Page, env: Pick<ScoutConfig, 'username' | 'password'>): Promise<void> {
    const userSel = 'input#userName, input#username, input[name="username"], input[type="text"]';
    const pwdSel = 'input#userPwd, input#password, input[name="password"], input[type="password"]';
    const submitSel = 'button.login-button, button[type="submit"], button:has-text("登录"), input[type="submit"]';
    const user = page.locator(userSel).first();
    const pwd = page.locator(pwdSel).first();
    const submit = page.locator(submitSel).first();
    if (await user.isVisible().catch(() => false)) {
        await user.fill(env.username);
        await pwd.fill(env.password);
        await submit.click();
        await page.waitForURL((url) => !url.toString().includes('/login'), { timeout: 60_000 }).catch(() => undefined);
        await page.waitForTimeout(1500);
    }
}

function buildFindAndClickSelectors(config: AgentConfig, title: string): string[] {
    const selectors = [
        `[role="menuitem"]:has-text("${title}")`,
        `.ant-menu-item:has-text("${title}")`,
        `.ant-menu-submenu-title:has-text("${title}")`,
        `a:has-text("${title}")`,
        `button:has-text("${title}")`,
    ];
    const globalNav = config.globalNavSelector?.trim();
    if (globalNav) {
        selectors.push(`${globalNav} [title="${title}"]`);
    }
    return selectors;
}

async function findAndClick(page: Page, title: string, config: AgentConfig): Promise<boolean> {
    const selectors = buildFindAndClickSelectors(config, title);
    for (const selector of selectors) {
        const locator = page.locator(selector).first();
        if (await locator.isVisible().catch(() => false)) {
            await locator.click();
            return true;
        }
    }
    return false;
}

async function clickMenuItemByText(page: Page, title: string, parentTitles: string[] = [], config: AgentConfig): Promise<boolean> {
    for (const parent of parentTitles) {
        if (await findAndClick(page, parent, config)) {
            await page.waitForTimeout(300);
        }
    }
    return findAndClick(page, title, config);
}

async function clickTabByText(page: Page, title: string): Promise<boolean> {
    const selectors = [
        `.ant-tabs-tab:has-text("${title}")`,
        `[role="tab"]:has-text("${title}")`,
        `.el-tabs__item:has-text("${title}")`,
    ];
    for (const selector of selectors) {
        const locator = page.locator(selector).first();
        if (await locator.isVisible().catch(() => false)) {
            await locator.click();
            await page.waitForTimeout(500);
            return true;
        }
    }
    return false;
}

async function waitForContentLoaded(page: Page, config: AgentConfig, timeout = 15_000): Promise<void> {
    const contentSelector = getConfigValue(config, 'contentSelector');
    const selectors = contentSelector.split(',').map((s) => s.trim()).filter(Boolean);
    for (const selector of selectors) {
        const content = page.locator(selector).first();
        if ((await content.count().catch(() => 0)) === 0) continue;
        try {
            await content.waitFor({ state: 'visible', timeout });
            return;
        } catch {
            // 尝试下一个选择器
        }
    }
    // 兜底：再等一会儿，让异步内容有机会渲染
    await page.waitForTimeout(2_000);
}

function extractDomInfo(page: Page, config: AgentConfig): Promise<DomInfo> {
    // 使用字符串传入 page.evaluate，避免 tsx/esbuild 注入的 __name helper 在浏览器端缺失。
    // 将配置中的选择器序列化后注入字符串。
    const globalNavSelectors = JSON.stringify([
        'nav',
        'aside',
        '[role="navigation"]',
        '[role="menu"]',
        '.ant-menu',
        '.ant-layout-sider',
        '.ant-pro-sider',
        '.sidebar',
        '.global-nav',
        ...(config.globalNavSelector ? config.globalNavSelector.split(',').map((s) => s.trim()) : []),
    ]);
    const contextClasses = JSON.stringify([
        ...(config.contextClasses ?? []),
    ]);
    return page.evaluate(`(() => {
        const GLOBAL_NAV_SELECTORS = ${globalNavSelectors};
        const CONTEXT_CLASSES = ${contextClasses};
        const isVisible = (el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        };
        const isInsideGlobalNav = (el) => {
            let node = el.parentElement;
            while (node) {
                if (node.matches?.(GLOBAL_NAV_SELECTORS.join(', '))) return true;
                node = node.parentElement;
            }
            return false;
        };
        const baseSelectors = [
            'a', 'button', 'input', 'select', 'textarea',
            '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="switch"]',
            '.ant-switch', '.ant-checkbox-wrapper', '.ant-radio-wrapper', '.ant-form-item',
            '.ant-btn', '.ant-input', '.ant-tabs-tab', '.ant-select', '.ant-slider',
            '.ant-table-row', '.ant-card', '.ant-collapse-header',
        ];
        const selector = baseSelectors.concat(CONTEXT_CLASSES).join(', ');
        const seen = new Set();
        const elements = [];
        for (const el of document.querySelectorAll(selector)) {
            const info = {
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute('role') || undefined,
                ariaLabel: el.getAttribute('aria-label') || undefined,
                placeholder: el.getAttribute('placeholder') || undefined,
                text: (el.textContent || '').trim().slice(0, 200) || undefined,
                class: el.className || undefined,
                dataTestid: el.getAttribute('data-testid') || undefined,
                id: el.id || undefined,
                name: el.getAttribute('name') || undefined,
                type: el.getAttribute('type') || undefined,
                href: el.href || undefined,
                visible: isVisible(el),
                isGlobalNav: isInsideGlobalNav(el),
            };
            const key = info.tag + '|' + info.text + '|' + info.class + '|' + info.id + '|' + info.dataTestid + '|' + info.isGlobalNav;
            if (seen.has(key)) continue;
            seen.add(key);
            elements.push(info);
            if (elements.length >= 300) break;
        }
        return {
            url: location.href,
            title: document.title,
            elements,
            tabs: [],
        };
    })()`) as Promise<DomInfo>;
}

async function extractDomWithTabs(page: Page, config: AgentConfig, maxTabs = 8): Promise<DomInfo> {
    const base = await extractDomInfo(page, config);
    const tabs = page.locator('.ant-tabs-tab, [role="tab"], .el-tabs__item, .nav-item');
    const count = await tabs.count();
    const tabInfos: TabDomInfo[] = [];
    for (let i = 0; i < Math.min(count, maxTabs); i++) {
        const tab = tabs.nth(i);
        if (!(await tab.isVisible().catch(() => false))) continue;
        const title = (await tab.textContent() || `Tab${i}`).trim();
        if (tabInfos.some((t) => t.title === title)) continue;
        try {
            await tab.click();
            await page.waitForTimeout(500);
            const dom = await extractDomInfo(page, config);
            tabInfos.push({ title, elements: dom.elements });
        } catch {
            // ignore single tab failure
        }
    }
    return { ...base, tabs: tabInfos };
}

async function navigateToTarget(page: Page, target: ScoutTarget, config: AgentConfig): Promise<void> {
    if (target.isTab && target.parentUrl && target.parentTitle) {
        const parentPath = target.menuPath?.slice(0, -1) ?? [];
        const clicked = await clickMenuItemByText(page, target.parentTitle, parentPath, config);
        if (!clicked) {
            await page.goto(target.parentUrl);
            await page.waitForLoadState('networkidle').catch(() => undefined);
        }
        await waitForContentLoaded(page, config);
        const tabClicked = await clickTabByText(page, target.title);
        if (tabClicked) await waitForContentLoaded(page, config);
    } else {
        const clicked = await clickMenuItemByText(page, target.title, target.menuPath, config);
        if (!clicked) {
            await page.goto(target.url);
            await page.waitForLoadState('networkidle').catch(() => undefined);
        }
        await waitForContentLoaded(page, config);
    }
}

export async function runBatchScout(config: ScoutConfig, agentConfig?: AgentConfig, runDir?: string): Promise<void> {
    const cfg = agentConfig ?? loadAgentConfig();
    // 运行产物统一目录（spec 2026-10-22）：相对 outputFile 解析到 runDir ?? AGENT_RUN_DIR ?? cwd，
    // 绝对路径保持不变（向后兼容显式指定路径的用法）
    const outRoot = runDir ?? process.env.AGENT_RUN_DIR ?? process.cwd();
    const targets = config.targets.map((t) => ({
        ...t,
        outputFile: path.isAbsolute(t.outputFile) ? t.outputFile : path.resolve(outRoot, t.outputFile),
    }));
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ ignoreHTTPSErrors: config.ignoreHttpsErrors });
    const page = await context.newPage();

    await page.goto(config.baseUrl);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await performLogin(page, config);

    for (const target of targets) {
        try {
            await navigateToTarget(page, target, cfg);
            const dom = await extractDomWithTabs(page, cfg);
            fs.mkdirSync(path.dirname(target.outputFile), { recursive: true });
            fs.writeFileSync(target.outputFile, JSON.stringify(dom, null, 2), 'utf-8');
            console.log(`[scout] 已采集 ${target.title} -> ${target.outputFile} (${dom.elements.length} 元素, ${dom.tabs.length} tabs)`);
        } catch (err) {
            console.log(`[scout] ${target.title} 采集失败: ${err}`);
            // 写入空结果，避免下游阻塞
            fs.mkdirSync(path.dirname(target.outputFile), { recursive: true });
            fs.writeFileSync(
                target.outputFile,
                JSON.stringify({ url: page.url(), title: target.title, elements: [], tabs: [] }, null, 2),
                'utf-8'
            );
        }
    }

    await browser.close();
}
