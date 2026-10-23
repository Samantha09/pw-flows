/**
 * Recorder 原型验证：让子 Agent 递归探索目标页面，
 * 包括抽屉、弹窗、下拉等动态叠加层，并生成 raw 风格的录制脚本和 DOM 快照。
 * 参考 browser-use 的元素编号 + 结构化动作空间思路。
 * 本版本使用批量动作规划：一次 LLM 调用返回多个动作，再顺序执行。
 *
 * 业务差异通过 agent/recorder/targets/<AGENT_TARGET>.json 注入。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test } from '../../fixtures';
import { loadLoginEnv } from '../utils/env';
import { performLogin } from '../utils/login';
import { clickMenuItemByText, waitForContentLoaded } from '../utils/menu';
import { extractDomWithTabs } from '../utils/tab-explorer';
import { startRecording, recordNavigate } from '../utils/page-recorder';
import { buildRecordedSpec } from '../utils/raw-script-builder';
import { buildInteractivePageView, findVisibleOverlayRoot } from '../utils/page-view';
import { buildPlanPrompt } from '../prompt/action/plan.prompt';
import { parsePlan, executePlan } from '../utils/action-plan';
import { generateInputValue } from '../utils/test-data-generator';
import type { RecorderHandle } from '../utils/page-recorder';
import type { AgentAction } from '../utils/action-space';
import type { IndexedElement } from '../utils/page-view';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage } from '@langchain/core/messages';
import { createChatModel } from '../llm/chat-model';
import { loadMinimalTargetFromEnv, menuTitle, menuParents, menuPathText } from './target-config';

interface ExploreOptions {
    page: import('@playwright/test').Page;
    llm: BaseChatModel;
    recorder: RecorderHandle;
    outputRoot: string;
    goal: string;
    history: string[];
    maxSteps: number;
    drawerMaxSteps: number;
    maxDepth: number;
    currentDepth: number;
    contextName: string;
    rootSelector?: string;
    actionsPerPlan: number;
}

/** 判断 fill 值是否为占位值，需要重新生成。 */
function isPlaceholderValue(value?: string): boolean {
    if (!value) return true;
    const trimmed = value.trim();
    return trimmed === '' || trimmed === 'test' || trimmed === '123';
}

/** 为批量计划中的 fill 动作补全合理的测试值。 */
async function enrichFillValues(
    actions: AgentAction[],
    elements: IndexedElement[],
    llm: BaseChatModel,
    goal: string
): Promise<void> {
    for (const action of actions) {
        if (action.type !== 'fill' || !isPlaceholderValue(action.value)) continue;
        const target = elements.find((el) => el.index === action.index);
        const label = target?.placeholder || target?.ariaLabel || target?.text || `输入框 ${action.index ?? '未知'}`;
        const generated = await generateInputValue(llm, {
            label,
            type: target?.type,
            pageContext: goal,
        });
        console.log(`为输入框 [${action.index}] 生成测试值「${generated}」`);
        action.value = generated;
    }
}

async function exploreContext(options: ExploreOptions): Promise<void> {
    const {
        page,
        llm,
        recorder,
        outputRoot,
        goal,
        history,
        maxSteps,
        maxDepth,
        currentDepth,
        contextName,
        rootSelector,
        actionsPerPlan,
    } = options;

    for (let step = 0; step < maxSteps; step++) {
        const view = await buildInteractivePageView(page, {
            maxElements: 40,
            rootSelector,
            screenshotPath: path.join(
                outputRoot,
                'debug',
                `debug-view-${contextName}-step-${step}.png`
            ),
        });
        const prefix = `[${contextName}] 第 ${step + 1}/${maxSteps} 批次`;
        console.log(`${prefix}：发现 ${view.elements.length} 个可交互元素`);
        if (view.elements.length === 0) {
            console.log(`${prefix}：当前区域没有可交互元素，结束本层探索`);
            break;
        }

        const prompt = buildPlanPrompt(view, goal, actionsPerPlan, history);
        const raw = String((await llm.invoke([new HumanMessage(prompt)])).text);
        const plan = parsePlan(raw);
        if (!plan) {
            console.log(`${prefix}：LLM 输出无法解析，跳过本轮`);
            continue;
        }
        console.log(`${prefix} 计划：`, JSON.stringify(plan.actions), plan.next_goal ?? '');

        // 如果计划里包含 done，先把 done 及之后的动作去掉，然后结束探索
        const doneIndex = plan.actions.findIndex((a) => a.type === 'done');
        const actions = doneIndex >= 0 ? plan.actions.slice(0, doneIndex) : plan.actions;
        const shouldStop = doneIndex >= 0;

        // 兜底：为占位 fill 值重新生成合理测试值
        await enrichFillValues(actions, view.elements, llm, goal);

        const result = await executePlan(page, actions, view.elements);
        console.log(`${prefix}：执行了 ${result.executed} 个动作${result.failed ? '，中途失败' : ''}`);

        await waitForContentLoaded(page);
        await page.waitForTimeout(600);
        await recorder.pull({ clear: true });
        history.push(`${prefix} -> ${JSON.stringify(actions.slice(0, result.executed))}`);

        // 检测是否弹出了新的抽屉/弹窗/下拉
        if (currentDepth < maxDepth) {
            const overlayRoot = await findVisibleOverlayRoot(page);
            if (overlayRoot) {
                console.log(`${prefix}：检测到叠加层 ${overlayRoot}，进入递归探索`);
                await exploreContext({
                    ...options,
                    history,
                    currentDepth: currentDepth + 1,
                    contextName: `${contextName}-overlay-${currentDepth + 1}`,
                    rootSelector: overlayRoot,
                    maxSteps: options.drawerMaxSteps,
                });
                console.log(`${prefix}：叠加层探索结束，回到本层`);
            }
        }

        if (shouldStop) {
            console.log(`${prefix}：LLM 返回 done，结束本层探索`);
            break;
        }

        if (result.failed && result.lastAction) {
            console.log(`${prefix}：动作执行失败，结束本层探索`);
            break;
        }
    }
}

test('录制目标页面（递归探索抽屉/弹窗）', async ({ page }) => {
    test.setTimeout(600_000);

    // 构造 LLM：createChatModel 内部会加载 agent.env，需先于读取环境变量的配置加载
    const llm = createChatModel(undefined, 8192);
    const target = loadMinimalTargetFromEnv();
    const { cfg, paths } = target;

    // 只清理当前 feature 目录和 debug 目录，避免影响其他页面的录制产物
    fs.rmSync(paths.rawDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(target.demoRoot, 'raw', 'debug'), { recursive: true });

    const env = loadLoginEnv(path.resolve(process.cwd(), 'login.env'));

    // 探索参数优先从 agent.env 读取；DEBUG=true 时使用更大的默认值
    const isDebug = process.env.DEBUG === 'true';
    const mainMaxSteps = parseInt(
        process.env.AGENT_EXPLORATION_MAX_STEPS ?? (isDebug ? '15' : '8'),
        10
    );
    const mainMaxDepth = parseInt(
        process.env.AGENT_EXPLORATION_MAX_DEPTH ?? (isDebug ? '3' : '2'),
        10
    );
    const drawerMaxSteps = parseInt(
        process.env.AGENT_DRAWER_MAX_STEPS ?? (isDebug ? '8' : '4'),
        10
    );
    const actionsPerPlan = parseInt(
        process.env.AGENT_ACTIONS_PER_PLAN ?? (isDebug ? '6' : '4'),
        10
    );
    console.log('当前模式：', isDebug ? 'DEBUG' : '普通');
    console.log(`主探索批次：${mainMaxSteps}，最大递归深度：${mainMaxDepth}，抽屉内批次：${drawerMaxSteps}，每批动作数：${actionsPerPlan}`);

    // 登录：先访问应用根地址，真实应用通常会自动重定向到登录页
    await page.goto(env.baseUrl);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    console.log('登录前页面 URL：', page.url());
    console.log('登录前页面标题：', await page.title());
    await page.screenshot({
        path: path.join(target.demoRoot, 'raw', 'debug', 'debug-login.png'),
    });
    await performLogin(page, env);

    // 启动录制器
    const recorder = await startRecording(page);
    await recordNavigate(page, env.baseUrl);

    // Agent 第一步：通过菜单进入目标页面
    const menuOk = await clickMenuItemByText(page, menuTitle(cfg), menuParents(cfg));
    if (!menuOk) {
        throw new Error(`未能通过菜单进入「${menuPathText(cfg)}」页面`);
    }
    await waitForContentLoaded(page);
    await recorder.pull({ clear: true });
    console.log('菜单点击后动作数：', recorder.getActions().length);

    // Agent 第二步：点击所有可见 Tab，录制器会自动记录这些点击
    await extractDomWithTabs(page);
    await recorder.pull({ clear: true });
    console.log('Tab 切换后动作数：', recorder.getActions().length);

    // Agent 第三步：递归探索内容区，包括抽屉、弹窗、下拉
    const goal =
        cfg.goal ??
        `探索「${menuPathText(cfg)}」页面内容区的所有可交互元素。` +
            '优先点击按钮、输入框、下拉框、检索条件；遇到弹窗/抽屉/下拉时，' +
            '要进入其中继续操作（选择下拉项、填写输入框、点击确认/清空/关闭等），' +
            '尽量覆盖每个动态区域后再返回。';
    const history: string[] = [];
    await exploreContext({
        page,
        llm,
        recorder,
        outputRoot: paths.rawDir,
        goal,
        history,
        maxSteps: mainMaxSteps,
        drawerMaxSteps,
        maxDepth: mainMaxDepth,
        currentDepth: 0,
        contextName: 'main',
        actionsPerPlan,
    });

    // 停止录制并采集最终 DOM 快照
    const actions = await recorder.stop();
    const finalDom = await extractDomWithTabs(page);

    // 产物写入 raw/{featureSlug}/
    fs.mkdirSync(paths.rawDir, { recursive: true });

    const script = buildRecordedSpec(actions, {
        testName: `${menuPathText(cfg)}-录制回放`,
        description: `由 Agent 递归探索「${menuPathText(cfg)}」页面时自动生成`,
    });
    fs.writeFileSync(paths.rawAutoRec, script);
    fs.writeFileSync(paths.rawAutoDom, JSON.stringify(finalDom, null, 2));

    // 同时在控制台输出关键信息，方便调试
    console.log('录制动作数：', actions.length);
    console.log('最终页面元素数：', finalDom.elements.length);
    console.log('Tab 页数：', finalDom.tabs?.length ?? 0);
    console.log('已写入产物目录：', paths.rawDir);
});
