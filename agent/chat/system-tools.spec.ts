// system-tools 单测：execute_script / analyze_screenshot / read_file / write_file。
// 文件操作用临时目录真实 IO；截图与视觉模型用内存 stub；不触网络与真实浏览器。
import { test, expect } from '../../fixtures';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { buildSystemTools } from './system-tools';
import type { SystemToolsContext } from './system-tools';
import { isDestructiveTool } from './capability-tools';
import { partitionTools, selectWorkerTools } from './agents/supervisor';
import type { Page } from '@playwright/test';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';

/** 构造最小 ctx：临时目录作项目根，stub 页面与模型。 */
function makeCtx(root: string, overrides: Partial<SystemToolsContext> = {}): SystemToolsContext {
    return {
        page: { current: undefined as unknown as Page },
        model: { invoke: async () => ({ content: '' }) } as unknown as BaseChatModel,
        projectRoot: root,
        ...overrides,
    };
}

function toolOf(ctx: SystemToolsContext, name: string) {
    return buildSystemTools(ctx).find((t) => t.name === name)!;
}

test.describe('execute_script', () => {
    test('正常命令返回退出码 0 与 stdout', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const run = toolOf(makeCtx(root), 'execute_script');
        const out = String(await run.invoke({ command: 'echo hello-pw' }));
        expect(out).toContain('退出码 0');
        expect(out).toContain('hello-pw');
    });

    test('非零退出返回退出码与 stderr', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const run = toolOf(makeCtx(root), 'execute_script');
        const out = String(await run.invoke({ command: 'echo err-out 1>&2; exit 3' }));
        expect(out).toContain('退出码 3');
        expect(out).toContain('err-out');
    });

    test('超时返回中文标注且如期 resolve', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const run = toolOf(makeCtx(root), 'execute_script');
        const started = Date.now();
        const out = String(await run.invoke({ command: 'sleep 30', timeoutMs: 300 }));
        expect(out).toContain('超时');
        expect(Date.now() - started).toBeLessThan(10_000);
    });

    test('超时且孙进程持有管道时依然如期 resolve', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const run = toolOf(makeCtx(root), 'execute_script');
        // 中间进程 fork 出 detached 孙进程并持有继承的管道，被杀后孙进程 reparent 逃逸出 pgrep 视野
        const cmd = `node -e "const c=require('child_process');const g=c.spawn('sleep',['30'],{stdio:'inherit',detached:true});g.unref();setTimeout(()=>{},30000)"`;
        const started = Date.now();
        const out = String(await run.invoke({ command: cmd, timeoutMs: 500 }));
        expect(out).toContain('超时');
        expect(Date.now() - started).toBeLessThan(10_000);
    });

    test('被信号终止如实报告，不报退出码 0', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const run = toolOf(makeCtx(root), 'execute_script');
        const out = String(await run.invoke({ command: 'kill -TERM $$' }));
        expect(out).toContain('SIGTERM');
        expect(out).not.toContain('退出码 0');
    });

    test('工作目录不存在返回中文启动失败', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const run = toolOf(makeCtx(root), 'execute_script');
        const out = String(await run.invoke({ command: 'echo x', cwd: '不存在目录' }));
        expect(out).toContain('启动失败');
    });

    test('cwd 越界被拒绝，不执行命令', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const run = toolOf(makeCtx(root), 'execute_script');
        const out = String(await run.invoke({ command: 'echo should-not-run', cwd: '../../' }));
        expect(out).toContain('路径越界');
        expect(out).not.toContain('should-not-run');
    });

    test('cwd 合法子目录内执行', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        mkdirSync(join(root, 'sub'));
        const run = toolOf(makeCtx(root), 'execute_script');
        const out = String(
            await run.invoke({ command: 'node -e "process.stdout.write(process.cwd())"', cwd: 'sub' })
        );
        expect(out).toContain(join(root, 'sub'));
    });

    test('超长输出被截断并标注', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const run = toolOf(makeCtx(root), 'execute_script');
        const out = String(await run.invoke({ command: `node -e "process.stdout.write('x'.repeat(10000))"` }));
        expect(out).toContain('已截断');
        expect(out.length).toBeLessThan(9000);
    });
});

test.describe('read_file', () => {
    test('正常读取项目根内文件', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        writeFileSync(join(root, 'a.txt'), '文件内容 abc');
        const read = toolOf(makeCtx(root), 'read_file');
        expect(String(await read.invoke({ path: 'a.txt' }))).toContain('文件内容 abc');
    });

    test('越界与不存在均返回中文错误', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const read = toolOf(makeCtx(root), 'read_file');
        expect(String(await read.invoke({ path: '../../etc/passwd' }))).toContain('路径越界');
        expect(String(await read.invoke({ path: '不存在.md' }))).toContain('不存在');
    });

    test('二进制文件拒绝读取', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        writeFileSync(join(root, 'bin.dat'), Buffer.from([0x00, 0x01, 0x02]));
        const read = toolOf(makeCtx(root), 'read_file');
        expect(String(await read.invoke({ path: 'bin.dat' }))).toContain('二进制');
    });

    test('超过 maxBytes 截断并标注', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        writeFileSync(join(root, 'long.txt'), 'y'.repeat(1000));
        const read = toolOf(makeCtx(root), 'read_file');
        const out = String(await read.invoke({ path: 'long.txt', maxBytes: 10 }));
        expect(out).toContain('已截断');
        expect(out.length).toBeLessThan(100);
    });
});

test.describe('write_file', () => {
    test('写入后可回读，摘要含字节数', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const write = toolOf(makeCtx(root), 'write_file');
        const out = String(await write.invoke({ path: 'out.txt', content: '你好世界' }));
        expect(out).toContain('已写入');
        expect(out).toContain('12'); // 4 个汉字 × 3 字节
        expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('你好世界');
    });

    test('嵌套父目录自动创建', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const write = toolOf(makeCtx(root), 'write_file');
        await write.invoke({ path: 'a/b/c.txt', content: 'nested' });
        expect(readFileSync(join(root, 'a/b/c.txt'), 'utf8')).toBe('nested');
    });

    test('越界路径被拒绝', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const write = toolOf(makeCtx(root), 'write_file');
        expect(String(await write.invoke({ path: '../escape.txt', content: 'x' }))).toContain('路径越界');
    });

    test('指向根外的符号链接不能逃逸沙箱（读与写）', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const outside = mkdtempSync(join(tmpdir(), 'sys-tools-out-'));
        writeFileSync(join(outside, 'secret.txt'), '机密内容');
        symlinkSync(outside, join(root, 'link-out'));
        const read = toolOf(makeCtx(root), 'read_file');
        expect(String(await read.invoke({ path: 'link-out/secret.txt' }))).toContain('路径越界');
        const write = toolOf(makeCtx(root), 'write_file');
        expect(String(await write.invoke({ path: 'link-out/hacked.txt', content: 'x' }))).toContain('路径越界');
    });

    test('根内符号链接正常读写', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        mkdirSync(join(root, 'real'));
        writeFileSync(join(root, 'real/a.txt'), '内部内容');
        symlinkSync(join(root, 'real'), join(root, 'link-in'));
        const read = toolOf(makeCtx(root), 'read_file');
        expect(String(await read.invoke({ path: 'link-in/a.txt' }))).toContain('内部内容');
        const write = toolOf(makeCtx(root), 'write_file');
        const out = String(await write.invoke({ path: 'link-in/b.txt', content: 'y' }));
        expect(out).toContain('已写入');
        expect(readFileSync(join(root, 'real/b.txt'), 'utf8')).toBe('y');
    });
});

test.describe('analyze_screenshot', () => {
    /** stub 页面：记录 screenshot 入参，返回固定 base64 编码前的原始字节。 */
    function stubPage(raw: string) {
        const captured: { opts?: unknown; raw: string } = { raw };
        const page = {
            isClosed: () => false,
            screenshot: async (opts?: unknown) => {
                captured.opts = opts;
                return Buffer.from(raw, 'base64');
            },
        } as unknown as Page;
        return { page, captured };
    }

    /** stub 视觉模型：记录收到的消息，返回固定文本。 */
    function stubVision(text: string, fail?: Error) {
        const captured: { msgs?: unknown[] } = {};
        const model = {
            invoke: async (msgs: unknown[]) => {
                captured.msgs = msgs;
                if (fail) throw fail;
                return { content: text };
            },
        } as unknown as BaseChatModel;
        return { model, captured };
    }

    test('截图经视觉模型问答，消息含图像与问题', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const { page, captured } = stubPage('aGVsbG8=');
        const vision = stubVision('模拟视觉回答');
        const shot = toolOf(makeCtx(root, { page: { current: page }, visionModel: vision.model }), 'analyze_screenshot');
        const out = String(await shot.invoke({ question: '页面渲染正常吗' }));
        expect(out).toContain('模拟视觉回答');
        expect(JSON.stringify(vision.captured.msgs)).toContain('data:image/png;base64,aGVsbG8=');
        expect(JSON.stringify(vision.captured.msgs)).toContain('页面渲染正常吗');
        // fullPage 缺省 false 透传给 screenshot
        expect(JSON.stringify(captured.opts)).toContain('"fullPage":false');
    });

    test('视觉模型抛错返回中文提示（模型不支持图像）', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const { page } = stubPage("aGVsbG8=");
        const vision = stubVision('', new Error('image not supported'));
        const shot = toolOf(makeCtx(root, { page: { current: page }, visionModel: vision.model }), 'analyze_screenshot');
        const out = String(await shot.invoke({ question: '看图' }));
        expect(out).toContain('图像');
        expect(out).toContain('ANTHROPIC_API_KEY');
    });

    test('页面缺失且无懒连接返回「浏览器未连接」', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const shot = toolOf(makeCtx(root), 'analyze_screenshot');
        expect(String(await shot.invoke({ question: '看图' }))).toContain('浏览器未连接');
    });

    test('页面已关闭时经 ensureBrowser 懒连接后截图成功', async () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const closed = { isClosed: () => true } as unknown as Page;
        const { page } = stubPage("aGVsbG8=");
        let connected = 0;
        const ctx = makeCtx(root, {
            page: { current: closed },
            visionModel: stubVision('懒连接后回答').model,
            ensureBrowser: async () => {
                connected++;
                ctx.page.current = page;
                return page;
            },
        });
        const shot = toolOf(ctx, 'analyze_screenshot');
        const out = String(await shot.invoke({ question: '看图' }));
        expect(connected).toBe(1);
        expect(out).toContain('懒连接后回答');
    });
});

test.describe('确认门破坏性判定', () => {
    test('read_file / analyze_screenshot 只读；execute_script / write_file 破坏性', () => {
        expect(isDestructiveTool('read_file')).toBe(false);
        expect(isDestructiveTool('analyze_screenshot')).toBe(false);
        expect(isDestructiveTool('execute_script')).toBe(true);
        expect(isDestructiveTool('write_file')).toBe(true);
    });

    test('沙箱根解析：root 本身与根内路径合法，根外拒绝', async () => {
        const root = resolve(mkdtempSync(join(tmpdir(), 'sys-tools-')));
        const read = toolOf(makeCtx(root), 'read_file');
        // 根内绝对路径合法（文件不存在 → 「不存在」而非「越界」）
        expect(String(await read.invoke({ path: join(root, 'nope.txt') }))).toContain('不存在');
        expect(String(await read.invoke({ path: '/etc/passwd' }))).toContain('路径越界');
    });

    test('工具全局可见（spec 2026-10-22）：系统工具进全量 worker 共享集，不再排他分组', () => {
        const root = mkdtempSync(join(tmpdir(), 'sys-tools-'));
        const tools = buildSystemTools(makeCtx(root));
        const workerNames = selectWorkerTools(tools).map((t) => t.name);
        expect(workerNames).toContain('read_file');
        expect(workerNames).toContain('analyze_screenshot');
        expect(workerNames).toContain('execute_script');
        expect(workerNames).toContain('write_file');
        // explore 覆盖映射不收系统工具
        expect([...partitionTools(tools).exploreOverrides.keys()]).toEqual([]);
    });
});
