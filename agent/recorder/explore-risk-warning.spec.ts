/**
 * Recorder 原型验证：让子 Agent 探索「实时防护 → 风险告警」页面，
 * 同时用页面录制器记录所有操作，最终生成 maf/raw 风格的录制脚本和 DOM 快照。
 * 参考 browser-use 的元素编号 + 结构化动作空间思路。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test } from '../../fixtures';
import { loadLoginEnv, loadDotEnv } from '../utils/env';
import { performLogin } from '../utils/login';
import { clickMenuItemByText, waitForContentLoaded } from '../utils/menu';
import { extractDomWithTabs } from '../utils/tab-explorer';
import { startRecording, recordNavigate } from '../utils/page-recorder';
import { buildRecordedSpec } from '../utils/raw-script-builder';
import { buildInteractivePageView } from '../utils/page-view';
import {
    buildActionPrompt,
    parseDecision,
    executeAction,
} from '../utils/action-space';
import { KimiProvider } from '../llm/kimi.provider';

test('录制实时防护 → 风险告警', async ({ page }) => {
    test.setTimeout(600_000);

    const outputRoot = path.resolve(__dirname, '../../demo-apps/aisecgw-demo/generated/raw');
    fs.rmSync(outputRoot, { recursive: true, force: true });
    fs.mkdirSync(outputRoot, { recursive: true });

    // 加载本地 LLM 配置
    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const env = loadLoginEnv(path.resolve(process.cwd(), 'login.env'));
    const llm = new KimiProvider();

    // 登录：先访问应用根地址，真实应用通常会自动重定向到登录页
    await page.goto(env.baseUrl);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    console.log('登录前页面 URL：', page.url());
    console.log('登录前页面标题：', await page.title());
    await page.screenshot({ path: path.join(outputRoot, 'debug-login.png') });
    await performLogin(page, env);

    // 启动录制器
    const recorder = await startRecording(page);
    await recordNavigate(page, env.baseUrl);

    // Agent 第一步：通过菜单进入目标页面
    const menuOk = await clickMenuItemByText(page, '风险告警', ['实时防护']);
    if (!menuOk) {
        throw new Error('未能通过菜单进入「实时防护 → 风险告警」页面');
    }
    await waitForContentLoaded(page);
    await recorder.pull({ clear: true });
    console.log('菜单点击后动作数：', recorder.getActions().length);

    // Agent 第二步：点击所有可见 Tab，录制器会自动记录这些点击
    await extractDomWithTabs(page);
    await recorder.pull({ clear: true });
    console.log('Tab 切换后动作数：', recorder.getActions().length);

    // Agent 第三步：用结构化动作空间让子 Agent 探索内容区
    const goal = '探索「实时防护 → 风险告警」页面内容区的按钮、输入框、检索条件等可交互元素，尽量多触发一次点击或输入，遇到弹窗/抽屉也尝试点击。';
    const history: string[] = [];
    const maxSteps = 8;
    for (let step = 0; step < maxSteps; step++) {
        const view = await buildInteractivePageView(page, {
            maxElements: 40,
            screenshotPath: path.join(outputRoot, `debug-view-step-${step}.png`),
        });
        console.log(`第 ${step + 1} 步：页面有 ${view.elements.length} 个可交互元素`);
        if (view.elements.length === 0) break;

        const prompt = buildActionPrompt(view, goal, history);
        const raw = await llm.chat([{ role: 'user', content: prompt }], { maxTokens: 2048 });
        const decision = parseDecision(raw);
        if (!decision) {
            console.log('第', step + 1, '步：LLM 输出无法解析，跳过');
            continue;
        }
        console.log('第', step + 1, '步决策：', JSON.stringify(decision.action), decision.next_goal ?? '');

        if (decision.action.type === 'done') {
            break;
        }

        const ok = await executeAction(page, decision.action, view.elements);
        if (ok) {
            await waitForContentLoaded(page);
            await page.waitForTimeout(600);
            await recorder.pull({ clear: true });
            history.push(`${step + 1}. ${decision.next_goal ?? ''} -> ${JSON.stringify(decision.action)}`);
        } else {
            console.log('第', step + 1, '步：动作执行失败');
            break;
        }
    }

    // 停止录制并采集最终 DOM 快照
    const actions = await recorder.stop();
    const finalDom = await extractDomWithTabs(page);

    // 产物写入 demo-apps/aisecgw-demo/generated/raw/realtime-protection/
    const dir = path.join(outputRoot, 'realtime-protection');
    fs.mkdirSync(dir, { recursive: true });

    const script = buildRecordedSpec(actions, {
        testName: '实时防护-风险告警-录制回放',
        description: '由 Agent 探索「实时防护 → 风险告警」页面时自动生成',
    });
    fs.writeFileSync(path.join(dir, 'risk-warning.rec.ts'), script);
    fs.writeFileSync(
        path.join(dir, 'risk-warning.dom.json'),
        JSON.stringify(finalDom, null, 2)
    );

    // 同时在控制台输出关键信息，方便调试
    console.log('录制动作数：', actions.length);
    console.log('最终页面元素数：', finalDom.elements.length);
    console.log('Tab 页数：', finalDom.tabs?.length ?? 0);
    console.log('已写入产物目录：', dir);
});
