import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { runBatchScout } from './batch-scout';

// 终审 I-3：外站（无登录表单）侦察不能整段失败——
// 登录必须是「有表单才执行」，否则目标站点由对话决定的 chat 场景侦察数据全丢。
test('runBatchScout：目标站无登录表单时跳过登录并完成采集（外站免登录）', async () => {
    const server = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<meta charset="utf-8"><h1>外部应用</h1><nav><a href="#/a">页面A</a></nav>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-scout-'));
        const outputFile = path.join(dir, 'a.dom.json');

        await expect(
            runBatchScout(
                {
                    baseUrl,
                    username: 'u',
                    password: 'p',
                    ignoreHttpsErrors: true,
                    targets: [{ title: '页面A', url: `${baseUrl}/#/a`, outputFile }],
                },
                {} as never // AgentConfig 缺省选择器即可
            )
        ).resolves.toBeUndefined();

        expect(fs.existsSync(outputFile)).toBe(true);
        const dom = JSON.parse(fs.readFileSync(outputFile, 'utf-8')) as { url?: string };
        expect(dom.url).toContain('127.0.0.1');
    } finally {
        server.close();
    }
});

// 运行产物统一目录（spec 2026-10-22 agent-run-output-dir）：
// 相对 outputFile 解析到 runDir（第三参）或 AGENT_RUN_DIR 环境变量，不再散落 cwd；绝对路径原样。
test('runBatchScout：相对 outputFile 解析到 runDir ?? AGENT_RUN_DIR', async () => {
    const server = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<meta charset="utf-8"><h1>外部应用</h1>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;
    const cfg = {
        baseUrl,
        username: 'u',
        password: 'p',
        ignoreHttpsErrors: true,
        targets: [{ title: '页面A', url: `${baseUrl}/#/a`, outputFile: './a.dom.json' }],
    };

    try {
        // 第三参 runDir 优先
        const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-scout-run-'));
        await runBatchScout(cfg, {} as never, runDir);
        expect(fs.existsSync(path.join(runDir, 'a.dom.json'))).toBe(true);
        expect(fs.existsSync(path.resolve('./a.dom.json'))).toBe(false); // 不写 cwd

        // 无第三参但设 AGENT_RUN_DIR 时落到环境变量目录
        const envDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-scout-env-'));
        process.env.AGENT_RUN_DIR = envDir;
        try {
            await runBatchScout(cfg, {} as never);
            expect(fs.existsSync(path.join(envDir, 'a.dom.json'))).toBe(true);
        } finally {
            delete process.env.AGENT_RUN_DIR;
        }
    } finally {
        server.close();
    }
});
