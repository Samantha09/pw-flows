import { defineConfig, devices } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

function loadEnvFile(filePath: string) {
    if (!fs.existsSync(filePath)) return;
    const content = fs.readFileSync(filePath, 'utf-8');
    for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        if (!(key in process.env)) {
            process.env[key] = value;
        }
    }
}

loadEnvFile(path.resolve(__dirname, 'login.env'));

const baseURL = (process.env.BASE_URL || 'https://172.16.53.199:8441').replace(/\/$/, '');
/** DEBUG=true 时打开可见浏览器，方便观察每步操作 */
const debug = process.env.DEBUG === 'true';

export default defineConfig({
    testDir: '.',
    /** 单条用例总时长上限（原 120s） */
    timeout: 60_000,
    /** 断言等待（原 30s） */
    expect: { timeout: 8_000 },
    retries: 0,
    workers: 1,
    fullyParallel: false,
    preserveOutput: 'never',
    /** 运行产物统一进点开头隐藏目录（2026-10-23 工作区归位约定） */
    outputDir: '.test-results',
    reporter: [
        ['list'],
        ['html', { open: 'never', outputFolder: '.report' }],
    ],
    use: {
        baseURL,
        /** DEBUG=true 时显示浏览器窗口 */
        headless: !debug,
        /** click / fill 等操作等待（未配置时可能拖到 test timeout） */
        actionTimeout: 10_000,
        navigationTimeout: 30_000,
        ignoreHTTPSErrors: process.env.IGNORE_HTTPS_ERRORS !== '0',
        locale: 'zh-CN',
        screenshot: 'on',
        video: 'off',
        trace: 'off',
        extraHTTPHeaders: {
            'Accept-Language': 'zh-CN',
        },
        /** 演示/调试慢放：SLOWMO=800 npx playwright test --headed 可看清每步操作 */
        launchOptions: { slowMo: Number(process.env.SLOWMO || 0) },
    },
    projects: [
        {
            name: 'chromium',
            use: {
                ...devices['Desktop Chrome'],
                channel: 'chrome',
            },
        },
    ],
});
