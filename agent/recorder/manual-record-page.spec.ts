/**
 * 手动录制模式：Agent 只负责登录并打开目标页面，
 * 真正的页面操作由测试人员在浏览器中完成。操作完成后创建 /tmp/agent-recording-done，
 * Agent 把录制的动作写成 raw 风格的脚本，并采集当前页面 DOM 快照。
 *
 * 业务差异通过 agent/recorder/targets/<AGENT_TARGET>.json 注入。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test } from '../../fixtures';
import { loadLoginEnv, loadDotEnv } from '../utils/env';
import { performLogin } from '../utils/login';
import { clickMenuItemByText, waitForContentLoaded } from '../utils/menu';
import { startRecording, recordNavigate } from '../utils/page-recorder';
import { buildRecordedSpec } from '../utils/raw-script-builder';
import { extractDomInfo } from '../utils/dom-extractor';
import { loadMinimalTargetFromEnv, menuTitle, menuParents, menuPathText } from './target-config';

const DONE_FILE = '/tmp/agent-recording-done';

/** 阻塞等待用户创建结束信号文件。 */
async function waitForRecordingDone(): Promise<void> {
    console.log('请在浏览器中完成操作，操作完成后请创建文件结束录制：');
    console.log(`  touch ${DONE_FILE}`);
    // 先删除旧信号文件
    try {
        fs.rmSync(DONE_FILE);
    } catch {
        // 文件不存在时忽略
    }
    while (true) {
        if (fs.existsSync(DONE_FILE)) {
            console.log('检测到结束信号文件，结束录制。');
            try {
                fs.rmSync(DONE_FILE);
            } catch {
                // 忽略清理失败
            }
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
}

test('手动录制目标页面', async ({ page }) => {
    test.setTimeout(600_000);

    // 加载本地配置
    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const target = loadMinimalTargetFromEnv();
    const { cfg, paths } = target;

    // 只清理当前 feature 目录和 debug 目录，避免影响其他页面的录制产物
    fs.rmSync(paths.rawDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(target.demoRoot, 'raw', 'debug'), { recursive: true });

    const env = loadLoginEnv(path.resolve(process.cwd(), 'login.env'));

    // 登录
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

    // 通过菜单进入目标页面
    const menuOk = await clickMenuItemByText(page, menuTitle(cfg), menuParents(cfg));
    if (!menuOk) {
        throw new Error(`未能通过菜单进入「${menuPathText(cfg)}」页面`);
    }
    await waitForContentLoaded(page);
    await recorder.pull({ clear: true });
    console.log(`已打开「${menuPathText(cfg)}」页面并开始录制。`);

    // 提示并等待用户操作
    await waitForRecordingDone();

    // 停止录制
    const actions = await recorder.stop();

    // 采集当前页面 DOM 快照（简单采集，不递归抽屉/弹窗）
    const finalDom = await extractDomInfo(page, { includeBbox: true });

    // 写入产物
    fs.mkdirSync(paths.rawDir, { recursive: true });

    const script = buildRecordedSpec(actions, {
        testName: `${menuPathText(cfg)}-手动录制回放`,
        description: `由用户手动操作「${menuPathText(cfg)}」页面时自动录制生成`,
    });
    fs.writeFileSync(paths.rawManualRec, script);
    fs.writeFileSync(paths.rawManualDom, JSON.stringify(finalDom, null, 2));

    console.log('录制动作数：', actions.length);
    console.log('最终页面元素数：', finalDom.elements.length);
    console.log('已写入产物目录：', paths.rawDir);
});
