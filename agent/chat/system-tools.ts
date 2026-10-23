/**
 * 系统工具：执行脚本 / 截图识图 / 文件读写。
 * 与 capability-tools / ops-tools 同层装配（runner.ts），破坏性工具由 runner 层
 * wrapWithConfirmGate 统一套确认门，本模块内部不做 interrupt。
 * 安全边界：所有文件路径与脚本 cwd 经 resolveInRoot 校验，只允许项目根内访问。
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, sep, dirname, relative, basename } from 'node:path';
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';
import { HumanMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Page } from '@playwright/test';
import type { PageHolder } from './browser-session';
import type { AgentLogger } from '../utils/logger';
import { createChatModel } from '../llm/chat-model';

/** 脚本执行默认/上限超时（毫秒）。 */
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
/** stdout/stderr 各自回喂模型的截断长度。 */
const OUTPUT_LIMIT = 4_000;
/** read_file 默认读取上限（64KB）。 */
const DEFAULT_MAX_BYTES = 65_536;
/** 单流增量缓冲上限（512KB）：防刷屏命令撑爆内存。 */
const STREAM_CAP = 512 * 1024;
/** 二进制嗅探范围：前 8000 字节含 \0 即视为二进制。 */
const BINARY_SNIFF_BYTES = 8_000;

export interface SystemToolsContext {
    /** 当前页面持有者；analyze_screenshot 执行时读 .current */
    page: PageHolder;
    /** 会话模型；视觉模型缺失时作为识图回退 */
    model: BaseChatModel;
    /** 项目根目录（沙箱边界）；缺省 process.cwd() */
    projectRoot?: string;
    logger?: AgentLogger;
    /** 懒连接回调：页面缺失/已关闭时先拉起浏览器再截图。缺省表示无懒连接。 */
    ensureBrowser?: () => Promise<Page>;
    /** 视觉模型覆盖；缺省尝试 createChatModel('claude')，构造失败退回会话模型 */
    visionModel?: BaseChatModel;
}

/**
 * 路径沙箱：把用户给定路径解析为绝对路径并校验必须落在根内。
 * 双重校验：lexical 前缀 + realpath（防止根内符号链接指向根外造成逃逸）。
 * 写场景目标可能尚不存在：自底向上找最近存在的祖先做 realpath 再拼接剩余段。
 * 越界抛中文错误（调用方统一 catch 转字符串回喂模型）。
 */
function resolveInRoot(root: string, p: string, forWrite = false): string {
    const abs = resolve(root, p);
    // 第一道：lexical 前缀（越界路径往往不存在，必须先于 realpath 判，否则被 ENOENT 抢先）
    if (abs !== root && !abs.startsWith(root + sep)) {
        throw new Error('路径越界：只允许访问项目目录内的文件');
    }
    const realRoot = realpathSync(root);
    if (!forWrite) {
        // 第二道：realpath 防符号链接逃逸
        const real = realpathSync(abs);
        if (real !== realRoot && !real.startsWith(realRoot + sep)) {
            throw new Error('路径越界：只允许访问项目目录内的文件');
        }
        return abs;
    }
    // 写场景：向上找最近存在的祖先目录
    const missing: string[] = [];
    let dir = dirname(abs);
    while (!existsSync(dir)) {
        missing.unshift(basename(dir));
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    const real = resolve(realpathSync(dir), ...missing, basename(abs));
    if (real !== realRoot && !real.startsWith(realRoot + sep)) {
        throw new Error('路径越界：只允许访问项目目录内的文件');
    }
    return abs;
}

/** 输出截断：超长部分以标注替换，防止撑爆模型上下文。 */
function truncate(text: string, limit = OUTPUT_LIMIT): string {
    return text.length > limit ? text.slice(0, limit) + `\n...[已截断，共 ${text.length} 字符]` : text;
}

/** 页面是否不可用：未连接（null/undefined）或已关闭。stub page 需防御无 isClosed。 */
function pageUnavailable(page: unknown): boolean {
    if (!page) return true;
    const isClosed = (page as { isClosed?: () => boolean }).isClosed;
    return typeof isClosed === 'function' && isClosed();
}

/** 视觉模型解析：显式注入 > claude 默认（构造失败退回）> 会话模型。 */
function resolveVisionModel(ctx: SystemToolsContext): BaseChatModel {
    if (ctx.visionModel) return ctx.visionModel;
    try {
        return createChatModel('claude');
    } catch {
        return ctx.model;
    }
}

interface CommandResult {
    code: number;
    signal: string | null;
    timedOut: boolean;
    spawnError: string | null;
    stdout: string;
    stderr: string;
    /** 输出是否因超内存上限被截断（区别于回喂模型前的长度截断） */
    overflow: boolean;
}

/**
 * 递归杀进程树（先子后父）：经 pgrep 找直接子进程逐层杀。
 * 不用进程组杀除——macOS 上 detached 的 kill(-pid) 实测 ESRCH 不可靠；
 * 也不用 tree-kill 依赖，pgrep 在 macOS/Linux 均自带。
 */
async function killTree(pid: number): Promise<void> {
    const children = await new Promise<string[]>((res) => {
        execFile('pgrep', ['-P', String(pid)], (e, stdout) => {
            res(e ? [] : stdout.trim().split('\n').filter(Boolean));
        });
    });
    for (const child of children) {
        await killTree(Number(child));
    }
    try {
        process.kill(pid, 'SIGKILL');
    } catch {
        // 进程已退出：忽略
    }
}

/**
 * shell 执行命令（spawn + 增量缓冲）：
 * - 用 'exit' 而非 'close' 事件收尾——'close' 要等 stdio 管道关闭，
 *   持有继承管道的逃逸孙进程（nohup/setsid/daemon 化）会让 'close' 永远不触发；
 *   'exit' 在直接子进程结束时即触发，超时路径因此总能如期返回。
 * - 超时经 killTree 杀整棵进程树（pgrep 递归，先子后父），并带硬兜底 settle。
 * - 信号终止（含 OOM-kill、外部 pkill）如实报告 signal，不误报退出码 0。
 */
function runCommand(command: string, cwd: string, timeoutMs: number): Promise<CommandResult> {
    return new Promise((resolvePromise) => {
        let settled = false;
        let timedOut = false;
        let overflow = false;
        let outBuf = '';
        let errBuf = '';
        const finish = (r: CommandResult) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            clearTimeout(hardSettle);
            resolvePromise(r);
        };
        // 单流增量缓冲上限：防止刷屏命令把超大输出灌进内存
        const append = (buf: Buffer, which: 'out' | 'err') => {
            if (overflow) return;
            const next = (which === 'out' ? outBuf : errBuf) + buf.toString('utf8');
            if (next.length > STREAM_CAP) {
                overflow = true;
                const capped = next.slice(0, STREAM_CAP);
                if (which === 'out') outBuf = capped;
                else errBuf = capped;
            } else if (which === 'out') {
                outBuf = next;
            } else {
                errBuf = next;
            }
        };
        const child = spawn('/bin/sh', ['-c', command], { cwd });
        child.stdout?.on('data', (d: Buffer) => append(d, 'out'));
        child.stderr?.on('data', (d: Buffer) => append(d, 'err'));
        // spawn 本身失败（如 cwd 不存在）只触发 'error'，exit/close 均不触发
        child.on('error', (e: NodeJS.ErrnoException) => {
            finish({
                code: -1,
                signal: null,
                timedOut,
                spawnError: e.code === 'ENOENT' ? '工作目录不存在' : e.message,
                stdout: outBuf,
                stderr: errBuf,
                overflow,
            });
        });
        child.on('exit', (code, signal) => {
            finish({
                code: timedOut ? -1 : (code ?? -1),
                signal,
                timedOut,
                spawnError: null,
                stdout: outBuf,
                stderr: errBuf,
                overflow,
            });
        });
        const timer = setTimeout(() => {
            timedOut = true;
            void killTree(child.pid!).finally(() => {
                try {
                    child.kill('SIGKILL');
                } catch {
                    // 已退出：忽略
                }
            });
        }, timeoutMs);
        // 硬兜底：杀树后 2s 仍未 settle（极端场景）直接返回，绝不悬挂 agent turn
        const hardSettle = setTimeout(() => {
            finish({
                code: -1,
                signal: null,
                timedOut: true,
                spawnError: null,
                stdout: outBuf,
                stderr: errBuf,
                overflow,
            });
        }, timeoutMs + 2_000);
    });
}

/** 构造系统工具集（4 个）。 */
export function buildSystemTools(ctx: SystemToolsContext): StructuredToolInterface[] {
    const root = resolve(ctx.projectRoot ?? process.cwd());

    const executeScript = tool(
        async (args: Record<string, unknown>) => {
            const command = String(args.command ?? '');
            if (!command.trim()) return '命令为空：请提供要执行的 shell 命令';
            let cwd: string;
            try {
                // cwd 只做 lexical 校验：目录不存在属合法输入（spawn 失败时返回中文启动错误）
                cwd = resolve(root, typeof args.cwd === 'string' ? args.cwd : '.');
                if (cwd !== root && !cwd.startsWith(root + sep)) {
                    throw new Error('路径越界：只允许访问项目目录内的文件');
                }
            } catch (e) {
                return (e as Error).message;
            }
            const timeoutMs = Math.min(
                typeof args.timeoutMs === 'number' && args.timeoutMs > 0 ? args.timeoutMs : DEFAULT_TIMEOUT_MS,
                MAX_TIMEOUT_MS
            );
            ctx.logger?.log(`执行脚本：${command}（cwd=${cwd}，超时 ${timeoutMs}ms）`);
            try {
                const r = await runCommand(command, cwd, timeoutMs);
                if (r.spawnError) return `命令启动失败：${r.spawnError}`;
                const parts: string[] = [];
                if (r.timedOut) parts.push(`命令执行超时（${Math.round(timeoutMs / 1000)}s），已终止`);
                else if (r.signal) parts.push(`被信号 ${r.signal} 终止（非超时）`);
                parts.push(`退出码 ${r.code}`);
                if (r.overflow) parts.push('（输出超内存上限，已截断）');
                parts.push(`stdout:\n${truncate(r.stdout) || '（空）'}`);
                parts.push(`stderr:\n${truncate(r.stderr) || '（空）'}`);
                return parts.join('\n');
            } catch (e) {
                return `命令执行失败：${(e as Error).message}`;
            }
        },
        {
            name: 'execute_script',
            description: '在本地项目目录内执行 shell 命令并返回输出（默认超时 30s，输出截断）',
            schema: z.object({
                command: z.string().describe('要执行的 shell 命令'),
                timeoutMs: z.number().optional().describe('超时毫秒数，默认 30000，上限 120000'),
                cwd: z.string().optional().describe('工作目录（相对项目根或绝对路径），默认项目根'),
            }),
        }
    );

    const analyzeScreenshot = tool(
        async (args: Record<string, unknown>) => {
            const question = String(args.question ?? '');
            if (!question.trim()) return '问题为空：请提供针对截图的问题';
            try {
                if (pageUnavailable(ctx.page.current)) {
                    if (!ctx.ensureBrowser) return '浏览器未连接：本会话未注入懒连接回调';
                    await ctx.ensureBrowser();
                }
                // Playwright 1.61 的 screenshot 不再支持 encoding 选项：取 Buffer 自行转 base64。
                const buf = await ctx.page.current.screenshot({ fullPage: args.fullPage === true });
                const base64 = Buffer.from(buf).toString('base64');
                const msg = new HumanMessage({
                    content: [
                        { type: 'text', text: question },
                        { type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } },
                    ],
                });
                let text: string;
                try {
                    const res = await resolveVisionModel(ctx).invoke([msg]);
                    text = typeof res.content === 'string' ? res.content : '';
                } catch (e) {
                    // 当前 provider 不支持图像输入是典型场景：给出可操作的中文提示。
                    return `视觉模型调用失败：${(e as Error).message}。当前模型可能不支持图像输入，请设置 ANTHROPIC_API_KEY 或以 claude provider 启动`;
                }
                return text || '（视觉模型未返回文本）';
            } catch (e) {
                return `截图分析失败：${(e as Error).message}`;
            }
        },
        {
            name: 'analyze_screenshot',
            description: '截取当前浏览器页面并基于截图回答一个视觉问题（页面渲染检查、异常定位等）',
            schema: z.object({
                question: z.string().describe('针对截图的自然语言问题，如「这个页面渲染是否正常」'),
                fullPage: z.boolean().optional().describe('是否截取整页，默认 false（仅视口）'),
            }),
        }
    );

    const readFile = tool(
        async (args: Record<string, unknown>) => {
            let abs: string;
            try {
                abs = resolveInRoot(root, String(args.path ?? ''));
            } catch (e) {
                const code = (e as NodeJS.ErrnoException).code;
                if (code === 'ENOENT') return `读取失败（文件不存在）：${args.path}`;
                return (e as Error).message;
            }
            const maxBytes =
                typeof args.maxBytes === 'number' && args.maxBytes > 0 ? args.maxBytes : DEFAULT_MAX_BYTES;
            try {
                const buf = readFileSync(abs);
                // 二进制嗅探：前 8000 字节含 \0 即拒绝，避免把二进制垃圾回喂模型。
                if (buf.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
                    return `二进制文件不支持读取：${args.path}`;
                }
                const text = buf.toString('utf8');
                return text.length > maxBytes
                    ? text.slice(0, maxBytes) + `\n...[已截断，共 ${text.length} 字符]`
                    : text;
            } catch (e) {
                const msg = (e as NodeJS.ErrnoException).code === 'ENOENT' ? '文件不存在' : (e as Error).message;
                return `读取失败（${msg}）：${args.path}`;
            }
        },
        {
            name: 'read_file',
            description: '读取项目目录内的文本文件内容（默认上限 64KB，二进制拒绝）',
            schema: z.object({
                path: z.string().describe('文件路径（相对项目根或绝对路径）'),
                maxBytes: z.number().optional().describe('读取字节上限，默认 65536'),
            }),
        }
    );

    const writeFile = tool(
        async (args: Record<string, unknown>) => {
            let abs: string;
            try {
                abs = resolveInRoot(root, String(args.path ?? ''), true);
            } catch (e) {
                return (e as Error).message;
            }
            const content = String(args.content ?? '');
            try {
                // 自动递归创建父目录：agent 自维护嵌套产物（pages/routes/specs）的必备语义。
                mkdirSync(dirname(abs), { recursive: true });
                writeFileSync(abs, content, 'utf8');
                const rel = relative(root, abs);
                ctx.logger?.log(`写入文件：${rel}（${Buffer.byteLength(content, 'utf8')} 字节）`);
                return `已写入 ${rel}（${Buffer.byteLength(content, 'utf8')} 字节）`;
            } catch (e) {
                return `写入失败：${(e as Error).message}`;
            }
        },
        {
            name: 'write_file',
            description: '向项目目录内写入文本文件（覆盖已有内容，自动创建缺失的父目录）',
            schema: z.object({
                path: z.string().describe('目标文件路径（相对项目根或绝对路径）'),
                content: z.string().describe('文件内容'),
            }),
        }
    );

    return [executeScript, analyzeScreenshot, readFile, writeFile];
}
