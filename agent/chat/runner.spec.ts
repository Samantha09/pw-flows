import { test, expect } from '../../fixtures';
import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, basename } from 'path';
import { z } from 'zod';
import { tool } from '@langchain/core/tools';
import { MemorySaver } from '@langchain/langgraph';
import type { AIMessage, ToolMessage } from '@langchain/core/messages';
import { AIMessageChunk } from '@langchain/core/messages';
import { ChatGenerationChunk } from '@langchain/core/outputs';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { LoginEnv } from '../state';
import { MockChatModel } from '../llm/mock-chat-model';
import { ChatRunner, recursionLimitFor } from './runner';
import { buildRestartBrowserTool } from './browser-tools';

const ENV: LoginEnv = {
    baseUrl: 'http://example.test',
    testServiceUrl: 'http://example.test',
    username: 'u',
    password: 'p',
    ignoreHttpsErrors: true,
};

const silentLogger = { log() {}, warn() {}, error() {} } as never;

test('recursionLimitFor 按每跳 2 个 super-step 折算', () => {
    expect(recursionLimitFor(25)).toBe(50);
    expect(recursionLimitFor(3)).toBe(6);
});

test('回合日志：content 为 block 数组（thinking+text）时只记纯文本，不出 [object Object]', async () => {
    const logged: string[] = [];
    const logger = { log: (m: string) => logged.push(m), warn() {}, error() {} } as never;
    // 模拟 deepseek 返回：thinking 块 + text 块（实跑翻车场景，runner 日志曾打 [object Object]）
    const model = new MockChatModel([
        { blocks: [{ type: 'thinking', thinking: '内部推理' }, { type: 'text', text: '纯文本回答' }] },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [],
    });

    await runner.turn('你好');

    const assistantLine = logged.find((m) => m.startsWith('助手：'));
    expect(assistantLine).toBe('助手：纯文本回答');
});

test('① 工具循环：执行能力工具 → 回填 ToolMessage → 末轮收束', async () => {
    const calls: string[] = [];
    const explore: StructuredToolInterface = tool(
        async () => {
            calls.push('explore_sitemap');
            return '发现 1 个页面';
        },
        { name: 'explore_sitemap', description: '探索', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_exploreagent', args: {} }] },
        { text: '已完成探索' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [explore],
        opsTools: [],
    });

    await expect(runner.turn('探索站点')).resolves.toBeUndefined();

    expect(calls).toEqual(['explore_sitemap']);
    // 迁移说明（supervisor 嵌套）：能力工具在 exploreAgent 内以节点形式执行，
    // 其结果是流水线数据而非对话消息（outputMode=last_message 也不并消息流），故不再断言 ToolMessage 出现在 runner.messages。
});

test('② 破坏性工具 + 用户拒绝 → 不执行副作用，回喂拒绝信息', async () => {
    const sideEffects: string[] = [];
    const del: StructuredToolInterface = tool(
        async () => {
            sideEffects.push('ran');
            return '已删除';
        },
        { name: 'deleteAllDrawerRulesExceptBuiltin', description: '删除', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '好的' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
        confirm: async () => false,
    });

    await runner.turn('删除规则');

    expect(sideEffects).toEqual([]);
    // 迁移说明（supervisor 嵌套）：拒绝信息 ToolMessage 在 runAgent 子图内，不并入主管消息流；
    // 「回喂拒绝信息」改经 model.calls 实证——runAgent 的下一轮模型输入里必须出现该 ToolMessage。
    const gotRejection = model.calls.some(
        (c) => c[c.length - 1].getType() === 'tool' && String(c[c.length - 1].content).includes('用户拒绝执行')
    );
    expect(gotRejection).toBe(true);
});

test('③ autoApprove → 破坏性工具直接执行', async () => {
    const sideEffects: string[] = [];
    const del: StructuredToolInterface = tool(
        async () => {
            sideEffects.push('ran');
            return '已删除';
        },
        { name: 'deleteAllDrawerRulesExceptBuiltin', description: '删除', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '好的' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        autoApprove: true,
        capabilityTools: [],
        opsTools: [del],
        confirm: async () => false,
    });

    await runner.turn('删除规则');

    expect(sideEffects).toEqual(['ran']);
});

test('③b 权限 allowlist 命中 → 破坏性工具不触发 confirm 直接执行', async () => {
    const sideEffects: string[] = [];
    let confirmCalls = 0;
    const del: StructuredToolInterface = tool(
        async () => {
            sideEffects.push('ran');
            return '已删除';
        },
        { name: 'deleteAllDrawerRulesExceptBuiltin', description: '删除', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '好的' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
        permissionRules: [{ tool: 'deleteAllDrawerRulesExceptBuiltin' }],
        confirm: async () => {
            confirmCalls += 1;
            return false;
        },
    });

    await runner.turn('删除规则');

    expect(confirmCalls).toBe(0);
    expect(sideEffects).toEqual(['ran']);
});

test('③c 权限 allowlist 不命中 → 仍走确认门', async () => {
    const sideEffects: string[] = [];
    let confirmCalls = 0;
    const del: StructuredToolInterface = tool(
        async () => {
            sideEffects.push('ran');
            return '已删除';
        },
        { name: 'deleteAllDrawerRulesExceptBuiltin', description: '删除', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '好的' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
        permissionRules: [{ tool: 'execute_script', pattern: 'npx tsc *' }],
        confirm: async () => {
            confirmCalls += 1;
            return false;
        },
    });

    await runner.turn('删除规则');

    expect(confirmCalls).toBe(1);
    expect(sideEffects).toEqual([]);
});

test('③d 答复 always → 记住允许：同工具再次调用免确认且规则落盘 local.json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-'));
    const sideEffects: string[] = [];
    let confirmCalls = 0;
    const wf: StructuredToolInterface = tool(
        async () => {
            sideEffects.push('ran');
            return '已写入';
        },
        {
            name: 'write_file',
            description: '写文件',
            schema: z.object({ path: z.string(), content: z.string() }),
        }
    );
    // supervisor 形态每个 runner.turn 需要 4 次模型调用：handoff → 工具 → 子 Agent 收尾 → supervisor 收尾
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'write_file', args: { path: 'a.ts', content: '一' } }] },
        { text: '子任务完成' },
        { text: '回合完成' },
        { toolCalls: [{ id: 'h2', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't2', name: 'write_file', args: { path: 'a.ts', content: '二' } }] },
        { text: '子任务完成' },
        { text: '回合完成' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [wf],
        outputRoot: dir,
        confirm: async () => {
            confirmCalls += 1;
            return 'always';
        },
    });

    await runner.turn('写文件');
    expect(confirmCalls).toBe(1);
    expect(sideEffects).toEqual(['ran']);

    await runner.turn('再写一次');
    expect(confirmCalls).toBe(1); // 记住允许：第二次同路径写入不再询问
    expect(sideEffects).toEqual(['ran', 'ran']);

    const saved = JSON.parse(readFileSync(join(dir, 'agent.permissions.local.json'), 'utf-8'));
    expect(saved.allow).toContain('write_file({"path":"a.ts"})');
});

test('③e grantPermission 对复合命令记精确规则：同命令不再问，改参数重新问', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-'));
    let confirmCalls = 0;
    const run: StructuredToolInterface = tool(async () => 'ok', {
        name: 'execute_script',
        description: '执行脚本',
        schema: z.object({ command: z.string() }),
    });
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'execute_script', args: { command: 'npx tsx a.ts 2>&1 | tail -80' } }] },
        { text: '子任务完成' },
        { text: '回合完成' },
        { toolCalls: [{ id: 'h2', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't2', name: 'execute_script', args: { command: 'npx tsx a.ts 2>&1 | tail -80' } }] },
        { text: '子任务完成' },
        { text: '回合完成' },
        { toolCalls: [{ id: 'h3', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't3', name: 'execute_script', args: { command: 'npx tsx a.ts 2>&1 | tail -99' } }] },
        { text: '子任务完成' },
        { text: '回合完成' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [run],
        outputRoot: dir,
        confirm: async () => {
            confirmCalls += 1;
            return 'always';
        },
    });

    await runner.turn('跑管道命令');
    await runner.turn('同样命令再来');
    expect(confirmCalls).toBe(1); // 精确规则命中，第二次免确认
    await runner.turn('换个行数');
    expect(confirmCalls).toBe(2); // 改参数重新问

    const saved = JSON.parse(readFileSync(join(dir, 'agent.permissions.local.json'), 'utf-8'));
    expect(saved.allow).toContain('execute_script({"command":"npx tsx a.ts 2>&1 | tail -80"})');
});

test('③f runDir：缺省落 .agent-output/<8位随机码>，显式传参优先，且写回 AGENT_RUN_DIR 给子进程', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-dir-'));
    // 同文件前序用例的 runner 会回写 AGENT_RUN_DIR（生产为单 runner 单进程，这是多用例共享进程的产物），先清场
    const savedEnv = process.env.AGENT_RUN_DIR;
    delete process.env.AGENT_RUN_DIR;
    try {
        // 缺省：构造后即建 .agent-output/<随机码>/；不注入 logger，构造日志「运行产物目录」即写入其中
        const r1 = new ChatRunner({
            env: ENV,
            page: { current: {} as never },
            model: new MockChatModel([{ text: 'ok' }]),
            checkpointer: new MemorySaver(),
            capabilityTools: [],
            opsTools: [],
            outputRoot: dir,
        });
        expect(basename(r1.runDir)).toMatch(/^[0-9a-f]{8}$/);
        expect(r1.runDir).toContain(join(dir, '.agent-output'));
        expect(readFileSync(join(r1.runDir, 'agent-run.log'), 'utf-8')).toContain('运行产物目录');

        // 显式 runDir 优先于随机码缺省
        const explicit = mkdtempSync(join(tmpdir(), 'run-dir-explicit-'));
        const r2 = new ChatRunner({
            env: ENV,
            page: { current: {} as never },
            model: new MockChatModel([{ text: 'ok' }]),
            logger: silentLogger,
            checkpointer: new MemorySaver(),
            capabilityTools: [],
            opsTools: [],
            outputRoot: dir,
            runDir: explicit,
        });
        expect(r2.runDir).toBe(explicit);

        // 子进程可见：AGENT_RUN_DIR 被回写为解析结果（execute_script 的 spawn 继承环境）
        expect(process.env.AGENT_RUN_DIR).toBe(explicit);
    } finally {
        if (savedEnv === undefined) delete process.env.AGENT_RUN_DIR;
        else process.env.AGENT_RUN_DIR = savedEnv;
    }
});

test('④ 工具抛错 → ToolNode 回喂 error，会话不抛', async () => {
    const boom: StructuredToolInterface = tool(
        async () => {
            throw new Error('节点炸了');
        },
        { name: 'explore_sitemap', description: 'boom', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_exploreagent', args: {} }] },
        { text: '已处理异常' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [boom],
        opsTools: [],
    });

    await expect(runner.turn('探索')).resolves.toBeUndefined();
    // 迁移说明（supervisor 嵌套）：工具异常被 exploreAgent 收进 errors 通道（AgentError），
    // 不产出 ToolMessage；「回喂 error」由 errors 通道承载，并顺带验证回合结束后的领域状态同步回写。
    expect(runner.state.errors?.some((e) => e.message.includes('explore_sitemap') && e.message.includes('节点炸了'))).toBe(
        true
    );
});

test('⑤ 每轮都请求工具 → 在跳数上限收敛并回喂中文提示', async () => {
    // 前 maxHopsPerTurn+1 跳请求工具，之后返回纯文本（第二轮正常完走）；
    // 阈值取 maxHops+1 的用意（终审实证）：奇数 limit 回归时第 4 次 agent 调用会执行
    // 并留下带悬空 tool_calls 的 AIMessage 尾部，dangling 断言如期失败；
    // 偶数 limit 下第 4 次调用发生在第二轮且被正常应答，测试通过。
    // tool_call id 必须每次唯一：否则悬空 id 会被前面的 ToolMessage「误应答」（复审实证）。
    let modelCalls = 0;
    let toolCallSeq = 0;
    // supervisor 形态下每「轮」是 supervisor 的一次模型调用：交替产出 handoff 与（supervisor 侧未挂载会报错的）工具调用，
    // 保证跳数持续累积直到触限；触限提示（HumanMessage）入检查点后改回纯文本，第二轮即可正常完走。
    // tool_call id 每次唯一，避免悬空 id 被前面的 ToolMessage 误应答。
    const model = new MockChatModel((messages) => {
        modelCalls += 1;
        if (messages.some((m) => String(m.content).includes('已达单轮工具调用上限'))) return { text: '收到' };
        if (modelCalls % 2 === 1) {
            return { toolCalls: [{ id: `h${++toolCallSeq}`, name: 'transfer_to_exploreagent', args: {} }] };
        }
        return { toolCalls: [{ id: `t${++toolCallSeq}`, name: 'explore_sitemap', args: {} }] };
    });
    const echo: StructuredToolInterface = tool(async () => 'ok', {
        name: 'explore_sitemap',
        description: '探索',
        schema: z.object({}),
    });
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        maxHopsPerTurn: 3,
        capabilityTools: [echo],
        opsTools: [],
    });

    await runner.turn('一直调用');

    expect(runner.messages.some((m) => String(m.content).includes('上限'))).toBe(true);

    // 防回归（审查 Critical/Important）：
    // 第二轮模型返回纯文本正常完走——若超限提示不在检查点，本轮 syncMessages 会把它冲掉；
    // 若检查点尾部残留带 tool_calls 却无 ToolMessage 应答的 AIMessage，dangling 断言会命中。
    await runner.turn('再来一轮');
    expect(runner.messages.some((m) => String(m.content).includes('已达单轮工具调用上限'))).toBe(true);
    const answeredToolCallIds = new Set(
        runner.messages.filter((m) => m.getType() === 'tool').map((m) => (m as ToolMessage).tool_call_id)
    );
    const dangling = runner.messages.some(
        (m) =>
            m.getType() === 'ai' &&
            ((m as AIMessage).tool_calls ?? []).some((c) => !answeredToolCallIds.has(c.id ?? ''))
    );
    expect(dangling).toBe(false);
});

test('②b reset 后历史清空、线程更换（Review Focus #2）', async () => {
    const echo: StructuredToolInterface = tool(async () => 'ok', {
        name: 'explore_sitemap',
        description: '探索',
        schema: z.object({}),
    });
    const model = new MockChatModel([{ text: '第一次' }, { text: '第二次' }]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [echo],
        opsTools: [],
    });

    await runner.turn('第一次提问');
    expect(runner.messages.length).toBeGreaterThan(0);

    runner.reset();
    expect(runner.messages).toHaveLength(0);

    await runner.turn('第二次提问');
    expect(runner.messages.some((m) => m.getType() === 'human' && String(m.content).includes('第二次提问'))).toBe(true);
    expect(runner.messages.some((m) => m.getType() === 'human' && String(m.content).includes('第一次提问'))).toBe(false);
});

test('restart_browser 是可用结构化工具：无入参、描述写明触发时机', () => {
    const tool = buildRestartBrowserTool(async () => ({}) as never);

    expect(tool.name).toBe('restart_browser');
    expect(tool.description).toContain('已关闭');
    expect(tool.description).toContain('不要调用');
});

test('runner 仅在传入 restartBrowser 时挂上 restart_browser', () => {
    const withRestart = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model: new MockChatModel(''),
        restartBrowser: async () => ({}) as never,
        logger: silentLogger,
    });
    expect(withRestart.listTools().map((t) => t.name)).toContain('restart_browser');

    const withoutRestart = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model: new MockChatModel(''),
        logger: silentLogger,
    });
    expect(withoutRestart.listTools().map((t) => t.name)).not.toContain('restart_browser');
});

test('restart_browser 不走确认门：模型调用时直接执行，不触发 confirm', async () => {
    let restarts = 0;
    let confirms = 0;
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 'r1', name: 'restart_browser', args: {} }] },
        { text: '环境已恢复' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        restartBrowser: async () => {
            restarts += 1;
            return {} as never;
        },
        confirm: async () => {
            confirms += 1;
            return true;
        },
        logger: silentLogger,
        checkpointer: new MemorySaver(),
    });

    await runner.turn('页面已关闭，请恢复环境');

    expect(restarts).toBe(1);
    expect(confirms).toBe(0); // 未走 interrupt，故 confirm 一次都没被调用
});

test('⑥ 打断：signal 透传 → turn 正常收束、图被截断、无悬空 tool_calls', async () => {
    const sideEffects: string[] = [];
    const del: StructuredToolInterface = tool(
        async () => {
            sideEffects.push('ran');
            return '已删除';
        },
        { name: 'deleteAllDrawerRulesExceptBuiltin', description: '删除', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '好的' },
    ]);
    const controller = new AbortController();
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
    });

    await expect(
        runner.turn('删除规则', {
            signal: controller.signal,
            confirm: async () => {
                controller.abort();
                return false;
            },
        })
    ).resolves.toBeUndefined();

    // 图被截断：确认后 resume 即被打断，resume 之后的模型调用从未发生。
    // 迁移说明（supervisor 嵌套）：触达 interrupt 前已发生 2 次模型调用（supervisor 派发 + runAgent 发起工具调用）。
    expect(model.calls.length).toBe(2);
    // 被打断的工具未执行，无副作用
    expect(sideEffects).toEqual([]);
    // 封尾：悬空 tool_calls 已被补偿 ToolMessage 应答
    const answered = new Set(
        runner.messages.filter((m) => m.getType() === 'tool').map((m) => (m as ToolMessage).tool_call_id)
    );
    const dangling = runner.messages.some(
        (m) => m.getType() === 'ai' && ((m as AIMessage).tool_calls ?? []).some((c) => !answered.has(c.id ?? ''))
    );
    expect(dangling).toBe(false);
    // 迁移说明（supervisor 嵌套）：打断点在 runAgent 子图内，悬空的 ai tool_calls 留在子图检查点，
    // 顶层 sealDanglingToolCalls 扫描顶层消息流为空、不写「已打断」信封；顶层无 dangling 已由上一行钉死。
});

test('⑦ 打断后可续跑：下一轮不抛、尾部无 dangling', async () => {
    let modelCalls = 0;
    const model = new MockChatModel(() => {
        modelCalls += 1;
        if (modelCalls === 1) {
            return { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] };
        }
        if (modelCalls === 2) {
            return { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] };
        }
        return { text: '好的' };
    });
    const del: StructuredToolInterface = tool(async () => '已删除', {
        name: 'deleteAllDrawerRulesExceptBuiltin',
        description: '删除',
        schema: z.object({}),
    });
    const controller = new AbortController();
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
    });

    await runner.turn('删除规则', {
        signal: controller.signal,
        confirm: async () => {
            controller.abort();
            return false;
        },
    });

    // 被封尾后的会话可继续使用，且真实模型不会因悬空 tool_use 报 400
    await expect(runner.turn('再来一句')).resolves.toBeUndefined();
    const answered = new Set(
        runner.messages.filter((m) => m.getType() === 'tool').map((m) => (m as ToolMessage).tool_call_id)
    );
    const dangling = runner.messages.some(
        (m) => m.getType() === 'ai' && ((m as AIMessage).tool_calls ?? []).some((c) => !answered.has(c.id ?? ''))
    );
    expect(dangling).toBe(false);
});

test('⑧ turn 传入的 confirm 覆盖构造时的 confirm', async () => {
    let constructed = 0;
    let passed = 0;
    const del: StructuredToolInterface = tool(async () => '已删除', {
        name: 'deleteAllDrawerRulesExceptBuiltin',
        description: '删除',
        schema: z.object({}),
    });
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '好的' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
        confirm: async () => {
            constructed += 1;
            return true;
        },
    });

    await runner.turn('删除规则', {
        confirm: async () => {
            passed += 1;
            return false;
        },
    });

    expect(passed).toBe(1);
    expect(constructed).toBe(0);
});

test('递归不变量：触限后消息流无悬空 tool_calls（每个 loop 各自持此不变量）', async () => {
    // supervisor 形态：模型每轮交替产出 handoff 与工具调用，跳数持续累积直至触限；
    // 触限收束后整条消息流里不得残留带 tool_calls 却无同 id ToolMessage 应答的 AIMessage。
    let modelCalls = 0;
    let seq = 0;
    const model = new MockChatModel(() => {
        modelCalls += 1;
        if (modelCalls <= 6) {
            if (modelCalls % 2 === 1) {
                return { toolCalls: [{ id: `h${++seq}`, name: 'transfer_to_exploreagent', args: {} }] };
            }
            return { toolCalls: [{ id: `t${++seq}`, name: 'explore_sitemap', args: {} }] };
        }
        return { text: '收到' };
    });
    const echo: StructuredToolInterface = tool(async () => 'ok', {
        name: 'explore_sitemap',
        description: '探索',
        schema: z.object({}),
    });
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        maxHopsPerTurn: 3,
        capabilityTools: [echo],
        opsTools: [],
    });

    await runner.turn('一直调用');

    const answeredToolCallIds = new Set(
        runner.messages.filter((m) => m.getType() === 'tool').map((m) => (m as ToolMessage).tool_call_id)
    );
    const dangling = runner.messages.some(
        (m) =>
            m.getType() === 'ai' &&
            ((m as AIMessage).tool_calls ?? []).some((c) => !answeredToolCallIds.has(c.id ?? ''))
    );
    expect(dangling).toBe(false);
});

test('播种：上回合的领域状态（goal/sitemap）经图通道进入 exploreAgent，扇出首轮即可读到', async () => {
    // runner.state 预置目标与未挖页；explore_sitemap 节点不回写 sitemap，
    // 扇出 Send 条件只能读到「播种进来的通道值」——若未播种，goal 为空 → 相关性 0 → 无扇出。
    const seen: string[] = [];
    const mkNode = (name: string, into?: (url: string) => void): StructuredToolInterface =>
        tool(
            async (args: { url?: string }) => {
                if (into && args.url) into(args.url);
                return `${name} ok`;
            },
            { name, description: name, schema: z.object({ url: z.string().optional() }) }
        );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_exploreagent', args: {} }] },
        { text: '探索完成' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [mkNode('explore_sitemap'), mkNode('scout', (u) => seen.push(u)), mkNode('mine_page')],
        opsTools: [],
    });
    runner.state.goal = 'http://x';
    runner.state.sitemap = [{ title: '甲', url: 'http://x/a', hasPageEntity: false } as never];

    await runner.turn('继续挖掘');

    expect(seen).toEqual(['http://x/a']); // 扇出分支钉住播种页，scout 被调用
});

test('C1 修复：工具路径（StructuredTool 闭包直写）写入回合末不被 syncDomain 回滚', async () => {
    // 生产接线形态：能力工具为 StructuredTool，写入只经闭包直达 runner.state；
    // 回合末同步必须保留闭包新值，而非用图通道（=播种旧值）覆盖回去。
    const stateRef: { current: import('../state').AgentState | null } = { current: null };
    const genCode: StructuredToolInterface = tool(
        async () => {
            stateRef.current!.generatedRoutes = [
                { filePath: 'routes/x.route.ts', content: '// x' } as never,
            ];
            return '已生成 route';
        },
        { name: 'generate_code', description: '编码', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_planagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'generate_code', args: {} }] },
        { text: '编码完成' },
        { text: '' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [genCode],
        opsTools: [],
    });
    stateRef.current = runner.state;

    await runner.turn('生成代码');

    expect(runner.state.generatedRoutes.map((f) => f.filePath)).toEqual(['routes/x.route.ts']);
});

test('C2 修复：explore_sitemap 工具路径写闭包后，扇出条件边当回合即可读到新页', async () => {
    // 首跑播种 sitemap=[]：工具把新页写进闭包，扇出必须基于闭包新值发 Send；
    // 若条件边只读图通道（工具路径对通道零写入），本回合一扇不挖。
    const scoutCalls: string[] = [];
    const explore: StructuredToolInterface = tool(
        async () => {
            runner.state.sitemap = [{ title: '甲', url: 'http://x/a', hasPageEntity: false } as never];
            return '发现 1 个页面';
        },
        { name: 'explore_sitemap', description: '探索', schema: z.object({}) }
    );
    const scout: StructuredToolInterface = tool(
        async (args: { url?: string }) => {
            scoutCalls.push(args.url ?? '');
            return 'scout ok';
        },
        { name: 'scout', description: '侦察', schema: z.object({ url: z.string().optional() }) }
    );
    const mine: StructuredToolInterface = tool(async () => 'mine ok', {
        name: 'mine_page',
        description: '挖矿',
        schema: z.object({ url: z.string().optional(), title: z.string().optional() }),
    });
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_exploreagent', args: {} }] },
        { text: '探索完成' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [explore, scout, mine],
        opsTools: [],
    });
    runner.state.goal = 'http://x';

    await runner.turn('探索站点');

    expect(scoutCalls).toEqual(['http://x/a']); // 本回合扇出分支钉住新发现的页
});

test('I1 修复：单回合单次 explore 失败，runner.state.errors 恰 1 条（子图双应用被吸收）', async () => {
    const boom: StructuredToolInterface = tool(
        async () => {
            throw new Error('节点炸了');
        },
        { name: 'explore_sitemap', description: 'boom', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_exploreagent', args: {} }] },
        { text: '已记录' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [boom],
        opsTools: [],
    });

    await runner.turn('探索');

    expect(runner.state.errors).toHaveLength(1);
    expect(runner.state.errors![0].message).toContain('节点炸了');
});

test('ensureBrowser 从 runner options 透传到默认装配的能力工具', async () => {
    // 走 buildCapabilityTools 默认路径（不注入 capabilityTools），page 未连接，
    // explore 阶段的 explore_sitemap 节点应触发 runner 级 ensureBrowser。
    let ensured = 0;
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_exploreagent', args: {} }] },
        { text: '探索完成' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: null } as never,
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        opsTools: [],
        ensureBrowser: async () => {
            ensured += 1;
            return {} as never;
        },
    });
    runner.state.goal = 'g';

    await expect(runner.turn('探索站点')).resolves.toBeUndefined();

    expect(ensured).toBeGreaterThanOrEqual(1);
});


test('turn 流式回调：onToken 只透传 supervisor 正文，子 Agent token 被过滤', async () => {
    // 共享脚本队列：supervisor 移交 → runAgent 的 LLM 消费文本轮（子 Agent 内部 token）→ supervisor 末轮正文。
    // 注：exploreAgent 纯确定性流程不调用 LLM，须用 runAgent 才能产生子图 token（探针实证）。
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { text: '子代理内部回答（不应透传）' },
        { text: 'supervisor 最终回答' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [],
    });

    const tokens: string[] = [];
    await runner.turn('探索站点', { onToken: (t) => tokens.push(t) });

    expect(tokens.join('')).toBe('supervisor 最终回答');
});

test('turn 流式回调：onToolCall 收到各 Agent 节点的工具调用（含移交与具名工具）', async () => {
    const sideEffects: string[] = [];
    const del: StructuredToolInterface = tool(
        async () => {
            sideEffects.push('ran');
            return '已删除';
        },
        { name: 'deleteAllDrawerRulesExceptBuiltin', description: '删除', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: { scope: 'drawer' } }] },
        { text: '好的' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
        confirm: async () => true,
    });

    const toolCalls: { name: string; argsSummary: string }[] = [];
    await runner.turn('删除规则', { onToolCall: (i) => toolCalls.push(i) });

    const names = toolCalls.map((c) => c.name);
    expect(names).toContain('transfer_to_runagent');
    expect(names).toContain('deleteAllDrawerRulesExceptBuiltin');
    const named = toolCalls.find((c) => c.name === 'deleteAllDrawerRulesExceptBuiltin');
    expect(named?.argsSummary).toContain('drawer');
});

test('turn 流式回调：onToken 分块到达，拼接等于完整正文', async () => {
    const model = new MockChatModel('完整回答');
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [],
    });

    const tokens: string[] = [];
    await runner.turn('hi', { onToken: (t) => tokens.push(t) });

    // 块数取决于模型流式粒度（mock 经框架聚合可能并块），关键不变量：逐块拼接 == 完整正文
    expect(tokens.length).toBeGreaterThanOrEqual(1);
    expect(tokens.every((t) => t.length > 0)).toBe(true);
    expect(tokens.join('')).toBe('完整回答');
});

test('⑩ 真实流式工具参数分片：首 chunk 只有 name，回合末补发完整参数摘要', async () => {
    // 模拟 @langchain/anthropic 真实行为（评审 finding I1 实证）：
    // content_block_start 首个 chunk 带 id+name、args 为空；后续 input_json_delta
    // 无 id 的 chunk 进 invalid_tool_calls，参数被切成片段——单 chunk mock 掩盖了这一点
    const { AIMessageChunk } = await import('@langchain/core/messages');
    const { ChatGenerationChunk } = await import('@langchain/core/outputs');
    class FragmentedToolModel extends MockChatModel {
        private streamCalls = 0;
        override async *_streamResponseChunks() {
            this.streamCalls += 1;
            if (this.streamCalls === 1) {
                yield new ChatGenerationChunk({
                    text: '',
                    message: new AIMessageChunk({
                        content: '',
                        tool_calls: [{ name: 'run_command', args: {}, id: 'c1' }],
                        tool_call_chunks: [{ type: 'tool_call_chunk', name: 'run_command', id: 'c1', index: 0, args: '' }],
                    }),
                });
                // input_json_delta 形态：只有 index+args 片段（无 id/name），
                // 框架会把它们同时留在 tool_call_chunks 与 invalid_tool_calls
                yield new ChatGenerationChunk({
                    text: '',
                    message: new AIMessageChunk({
                        content: '',
                        tool_call_chunks: [{ type: 'tool_call_chunk', index: 0, args: '{"cmd":"ls' }],
                    }),
                });
                yield new ChatGenerationChunk({
                    text: '',
                    message: new AIMessageChunk({
                        content: '',
                        tool_call_chunks: [{ type: 'tool_call_chunk', index: 0, args: ' -la"}' }],
                    }),
                });
                return;
            }
            yield new ChatGenerationChunk({ text: '完成', message: new AIMessageChunk({ content: '完成' }) });
        }
    }
    const runCommand: StructuredToolInterface = tool(async () => 'ok', {
        name: 'run_command',
        description: '执行命令',
        schema: z.object({ cmd: z.string() }),
    });
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model: new FragmentedToolModel([{ text: '完成' }]),
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        maxHopsPerTurn: 3,
        capabilityTools: [runCommand],
        opsTools: [],
    });

    const toolInfos: { name: string; argsSummary: string }[] = [];
    await runner.turn('跑命令', { onToolCall: (info) => toolInfos.push(info) });

    // 探针实证：langgraph messages 流按模型调用聚合 chunk（3 个分片 → 1 条聚合消息，
    // tool_call_chunks 按 index 拼接出完整 args），所以活动行首见即带完整参数摘要。
    // runner 内的片段累积+回合末补发是双保险：若未来框架改按 chunk 透传（首 chunk 参数为 {}），
    // 补发逻辑兜住完整摘要。
    expect(toolInfos).toEqual([{ name: 'run_command', argsSummary: '{"cmd":"ls -la"}' }]);
});

// ── 错误分流与自愈回环（spec 2026-10-20 §2.2）──

/** 带 HTTP status 的错误（模拟 SDK APIError 的关键面）。 */
const errWithStatus = (msg: string, status: number): Error => Object.assign(new Error(msg), { status });

const repairExplore = tool(async () => '发现 1 个页面', {
    name: 'explore_sitemap',
    description: '探索',
    schema: z.object({}),
});

/** 首次调用正常发起工具调用、之后吐一个 chunk 再抛错：保证失败路径前图已连续执行（出错位置有流事件）。 */
class FirstToolThenThrowModel extends MockChatModel {
    private n = 0;
    override async *_streamResponseChunks(messages: never[]) {
        this.calls.push(messages as never);
        this.n += 1;
        if (this.n === 1) {
            // 先正常发起一次工具调用：图走到 ToolNode 后必然再调模型，失败路径才被触发
            yield new ChatGenerationChunk({
                text: '',
                message: new AIMessageChunk({
                    content: '',
                    tool_calls: [{ name: 'explore_sitemap', args: {}, id: 't1' }],
                    tool_call_chunks: [{ type: 'tool_call_chunk', name: 'explore_sitemap', id: 't1', index: 0, args: '' }],
                }),
            });
            return;
        }
        // 先吐一个 chunk 再抛：流事件带检查点命名空间，where 才有值（与真实 400 场景一致）
        yield new ChatGenerationChunk({ text: '思考中', message: new AIMessageChunk({ content: '思考中' }) });
        throw errWithStatus('400 确定性参数错误', 400);
    }
}

function makeRepairRunner(model: MockChatModel, extra: Record<string, unknown> = {}) {
    return new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [],
        // 瞬时重试退避注入：测试不真睡
        sleep: () => Promise.resolve(),
        ...extra,
    } as never);
}

test('自愈成功：首次调用失败，错误反馈注入后主管自行收敛', async () => {
    let n = 0;
    const model = new MockChatModel(() => {
        n += 1;
        if (n === 1) throw errWithStatus('400 确定性参数错误', 400);
        return '已分析失败原因并换方案完成';
    });
    const runner = makeRepairRunner(model);
    const errors: { message: string; where?: string }[] = [];

    await runner.turn('探索站点', { onTurnError: (info) => errors.push(info) });

    expect(errors).toEqual([]);
    // 1 次原始调用 + 1 次自愈恢复
    expect(model.calls).toHaveLength(2);
    // 第二次调用收到注入的错误反馈（写入检查点而非仅内存）
    expect(
        model.calls[1].some((m) => m.getType() === 'human' && String(m.content).includes('内部调用失败'))
    ).toBe(true);
});

test('自愈超限：持续失败 1+2 次后放弃，onTurnError 透出 where', async () => {
    const model = new FirstToolThenThrowModel([{ text: 'x' }]);
    const runner = makeRepairRunner(model, { capabilityTools: [repairExplore] });
    const errors: { message: string; where?: string }[] = [];

    await expect(runner.turn('探索站点', { onTurnError: (info) => errors.push(info) })).rejects.toThrow(
        '确定性参数错误'
    );

    // 1 次正常 + 1 原始失败 + 2 自愈恢复 = 4 次模型调用
    expect(model.calls).toHaveLength(4);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('确定性参数错误');
    expect(errors[0].where).toBe('supervisor');
});

test('瞬时错误：429 自动退避重试，不注入反馈、不耗自愈额度', async () => {
    let n = 0;
    const model = new MockChatModel(() => {
        n += 1;
        if (n <= 2) throw errWithStatus('429 限流', 429);
        return '重试后成功';
    });
    const runner = makeRepairRunner(model);
    const errors: unknown[] = [];

    await runner.turn('探索站点', { onTurnError: (info) => errors.push(info) });

    expect(errors).toEqual([]);
    expect(model.calls).toHaveLength(3);
    // 瞬时重试不注入反馈消息：第二次调用只见原始用户输入
    expect(model.calls[1].some((m) => String(m.content).includes('内部调用失败'))).toBe(false);
});

test('瞬时重试耗尽后落入自愈：先自动重试 2 次再注入反馈', async () => {
    let n = 0;
    const model = new MockChatModel(() => {
        n += 1;
        if (n <= 3) throw errWithStatus('429 限流', 429);
        return '自愈成功';
    });
    const runner = makeRepairRunner(model);

    await runner.turn('探索站点', {});

    expect(model.calls).toHaveLength(4);
    // 第 4 次调用（自愈恢复）带上了错误反馈
    expect(
        model.calls[3].some((m) => m.getType() === 'human' && String(m.content).includes('内部调用失败'))
    ).toBe(true);
});

test('自愈计数按回合重置：连续两回合各失败两次后都能自愈成功', async () => {
    let n = 0;
    const model = new MockChatModel(() => {
        n += 1;
        // 每回合两次确定性失败后才成功（第 3、6 次成功）
        if (n % 3 !== 0) throw errWithStatus('400 确定性参数错误', 400);
        return '完成';
    });
    const runner = makeRepairRunner(model);

    await runner.turn('第一回合', {});
    await runner.turn('第二回合', {});

    // 若计数跨回合累积，第二回合第二次失败时即放弃（2 次额度在第一回合已用光）
    expect(model.calls).toHaveLength(6);
    expect(String(runner.messages.at(-1)?.content)).toContain('完成');
});

test('封尾助手：检查点尾部悬空 tool_call 补写 ToolMessage（Ruling：abort 场景不可稳定复现）', async () => {
    // Ruling（Task 2）：原计划用「打断停在 tool 节点前」验证封尾，但探针实证 langgraph 0.2.74
    // 在 abort/出错时回滚未完成节点的产出——检查点里根本不会出现悬空 tool_call（spec 测试策略修订）。
    // 封尾助手本身仍值得保留（防御性），改为 stub graph 的单元级验证。
    const { AIMessage, ToolMessage } = await import('@langchain/core/messages');
    const runner = makeRepairRunner(new MockChatModel('x'));
    const dangling = new AIMessage({
        content: '',
        tool_calls: [{ id: 'c1', name: 'explore_sitemap', args: {}, type: 'tool_call' }],
    });
    const answered = new ToolMessage({ content: 'ok', tool_call_id: 'c2' });
    let captured: unknown;
    const fake = runner as unknown as {
        graph: { getState: () => Promise<unknown>; updateState: (_c: unknown, v: unknown) => Promise<void> };
        sealDanglingToolCalls: (text?: string) => Promise<void>;
    };
    fake.graph.getState = async () => ({ values: { messages: [dangling, answered] } });
    fake.graph.updateState = async (_c, v) => {
        captured = v;
    };
    await fake.sealDanglingToolCalls('（测试封尾）');
    const sealed = (captured as { messages: ToolMessage[] }).messages;
    expect(sealed).toHaveLength(1);
    expect(sealed[0].tool_call_id).toBe('c1');
    expect(String(sealed[0].content)).toBe('（测试封尾）');
});

test('onTurnError 回调自身抛错：原始错误仍原样抛出', async () => {
    const model = new MockChatModel(() => {
        throw errWithStatus('400 原始错误', 400);
    });
    const runner = makeRepairRunner(model);

    await expect(
        runner.turn('探索站点', {
            onTurnError: () => {
                throw new Error('透出回调炸了');
            },
        })
    ).rejects.toThrow('原始错误');
});

test('错误日志带完整堆栈（终审 I1）', async () => {
    const logged: string[] = [];
    const logger = { log() {}, warn() {}, error: (m: string) => logged.push(m) } as never;
    const model = new FirstToolThenThrowModel([{ text: 'x' }]);
    const runner = makeRepairRunner(model, { capabilityTools: [repairExplore], logger });
    await expect(runner.turn('探索', { onTurnError() {} })).rejects.toThrow('确定性参数错误');
    // 至少一条 error 日志含堆栈（含本 spec 文件帧），而非只有 message 一行
    expect(logged.some((l) => l.includes('runner.spec'))).toBe(true);
});

// 2026-10-20 终审 fix pass 实证：子图（runAgent）内模型失败时，自愈路径的 updateState(反馈)
// +next=null 未重驱失败节点、图零事件静默收束（lessons #6）。修复：自愈 resume 段零事件收束
// 判定自愈未生效，透出原始错误（上报而非静默）。where='runAgent' 为正确归因：
// 自愈 resume 段（next=null）保留归因，失败的正是 runAgent。
test('子图内失败：自愈 resume 静默收束时透出原始错误（终审吞错修复）', async () => {
    // 走测试 ⑥ 实证模式：supervisor 派 transfer_to_runagent → runAgent 子图内触 interrupt。
    const del = tool(async () => '已删除', { name: 'deleteAllDrawerRulesExceptBuiltin', description: '删除', schema: z.object({}) });
    let n = 0;
    const model = new MockChatModel(() => {
        n += 1;
        if (n === 1) return { toolCalls: [{ id: 'r1', name: 'transfer_to_runagent', args: {} }] };
        if (n === 2) return { toolCalls: [{ id: 'd1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] };
        // 第三段：confirm 放行后 runAgent 重调模型，在任何流事件前即抛错
        throw errWithStatus('400 第三段失败', 400);
    });
    const runner = makeRepairRunner(model, { capabilityTools: [], opsTools: [del], confirm: async () => true });
    const errors: { where?: string }[] = [];
    await expect(runner.turn('删规则', { onTurnError: (i) => errors.push(i) })).rejects.toThrow('第三段失败');
    expect(errors).toHaveLength(1);
    expect(errors[0].where).toBe('runAgent');
});


// ── diagnoseTools 接线（spec 2026-10-20 diagnoseAgent §4）──

test('诊断工具入 runner 工具集且过确认门分类', () => {
    const runner = makeRepairRunner(new MockChatModel('ok'), {
        diagnoseHooks: {
            resetConversation() {},
            rerunLastTurn() {},
        },
    });
    const names = runner.listTools().map((t) => t.name);
    for (const n of ['read_agent_log', 'get_session_state', 'reset_conversation', 'rerun_last_turn']) {
        expect(names).toContain(n);
    }
});

test('turn 入口记录 lastUserInput 到 diagnoseHooks', async () => {
    const hooks: { resetConversation(): void; rerunLastTurn(): void; lastUserInput?: string } = {
        resetConversation() {},
        rerunLastTurn() {},
    };
    const runner = makeRepairRunner(new MockChatModel('ok'), { diagnoseHooks: hooks });
    await runner.turn('帮我探索这个站点', {});
    expect(hooks.lastUserInput).toBe('帮我探索这个站点');
});

test('turn 入口：系统指令输入不覆盖 lastUserInput（终审 I-3，rerun 语义正确性）', async () => {
    const hooks: { resetConversation(): void; rerunLastTurn(): void; lastUserInput?: string } = {
        resetConversation() {},
        rerunLastTurn() {},
    };
    const runner = makeRepairRunner(new MockChatModel('ok'), { diagnoseHooks: hooks });
    await runner.turn('生成测试计划', {});
    expect(hooks.lastUserInput).toBe('生成测试计划');
    // 自动调起/手动 /doctor 的诊断回合输入也是一条 turn，绝不能覆盖用户上一条真实输入，
    // 否则 rerun_last_turn 重跑的是诊断指令而非失败的原始输入
    await runner.turn('（系统指令：上轮回合失败，错误如上。请调 diagnoseAgent 排查根因并给出修复建议。）', {});
    expect(hooks.lastUserInput).toBe('生成测试计划');
});

// ---- 会话级目标站点（spec 2026-10-20 session-target-url §3.2）----

test('setTarget：合法 URL 剥尾斜杠写入 state，非法 URL 抛中文错', () => {
    const runner = makeRepairRunner(new MockChatModel('ok'));
    runner.setTarget('http://127.0.0.1:8000/');
    expect(runner.state.targetUrl).toBe('http://127.0.0.1:8000');
    expect(() => runner.setTarget('not-a-url')).toThrow(/目标站点/);
    expect(() => runner.setTarget('ftp://x.test')).toThrow(/目标站点/);
});

test('turn 入口解析输入中的 URL 写入 state.targetUrl（lazy connect 前生效）', async () => {
    const runner = makeRepairRunner(new MockChatModel('ok'));
    await runner.turn('探索 http://127.0.0.1:8000 这个站点', {});
    expect(runner.state.targetUrl).toBe('http://127.0.0.1:8000');
});

test('turn 入口：输入无 URL 或 URL 不合法时不覆盖已设目标', async () => {
    const runner = makeRepairRunner(new MockChatModel('ok'));
    runner.setTarget('http://a.test');
    await runner.turn('随便聊聊', {});
    expect(runner.state.targetUrl).toBe('http://a.test');
    await runner.turn('看看 ftp://bad 这个', {});
    expect(runner.state.targetUrl).toBe('http://a.test');
});

test('turn 入口：URL 必须写进图状态通道（探索节点读的是图状态，缺通道则运行时必失败）', async () => {
    const saver = new MemorySaver();
    const runner = makeRepairRunner(new MockChatModel('ok'), { checkpointer: saver });
    await runner.turn('探索 http://127.0.0.1:8000', {});
    const threadId = (runner as unknown as { threadId: string }).threadId;
    const tuple = await saver.getTuple({ configurable: { thread_id: threadId } } as never);
    const channels = (tuple?.checkpoint as unknown as { channel_values: Record<string, unknown> }).channel_values;
    expect(channels.targetUrl).toBe('http://127.0.0.1:8000');
});

test('turn 入口：URL 紧跟括号（8000(HTTP 200)）时仍能正确解析，不被括号污染', async () => {
    // 实跑翻车场景：用户首轮输入「地址:http://127.0.0.1:8000(HTTP 200)- ...」，
    // 旧正则 \S+ 贪婪吃进 "(HTTP"，new URL 校验失败后被静默丢弃 → 探索节点报「目标站点未设置」
    const runner = makeRepairRunner(new MockChatModel('ok'));
    await runner.turn('地址:http://127.0.0.1:8000(HTTP 200)- 进程 PID:77279（父 shell)- 账号 / 密码 :admin / ant.design', {});
    expect(runner.state.targetUrl).toBe('http://127.0.0.1:8000');
});

test('turn 入口：URL 后跟中文括号/引号/顿号等边界字符时正确截断', async () => {
    const runner = makeRepairRunner(new MockChatModel('ok'));
    await runner.turn('站点（http://a.test/x），管理员 admin', {});
    expect(runner.state.targetUrl).toBe('http://a.test/x');
});

test('turn 入口：后续回合给出新的合法 URL 覆盖旧目标（对话指哪打哪）', async () => {
    const runner = makeRepairRunner(new MockChatModel('ok'));
    await runner.turn('探索 http://a.test', {});
    expect(runner.state.targetUrl).toBe('http://a.test');
    await runner.turn('再探索 http://b.test/x', {});
    expect(runner.state.targetUrl).toBe('http://b.test/x');
});

// ── UiEvent 事件流（spec 2026-10-21 §4.1）──

test('事件流：supervisor 单回合序列 turn_started → token → turn_finished', async () => {
    const model = new MockChatModel('最终回答');
    const runner = makeRepairRunner(model);

    await runner.turn('探索站点');

    const events = runner.events.snapshot();
    expect(events[0]).toEqual({ kind: 'turn_started', input: '探索站点' });
    expect(events[events.length - 1]).toEqual({ kind: 'turn_finished', failed: false });
    expect(events.some((e) => e.kind === 'token')).toBe(true);
});

test('事件流：handoff 驱动 agent_active 往返（supervisor→run→supervisor）', async () => {
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { text: '子代理内部回答' },
        { text: 'supervisor 最终回答' },
    ]);
    const runner = makeRepairRunner(model);

    await runner.turn('跑一下');

    const active = runner.events.snapshot().filter((e) => e.kind === 'agent_active');
    expect(active.map((e) => (e as { agent: string }).agent)).toEqual(['run', 'supervisor']);
    const calls = runner.events.snapshot().filter((e) => e.kind === 'tool_call');
    expect(calls[0]).toMatchObject({ kind: 'tool_call', agent: 'supervisor', name: 'transfer_to_runagent' });
});

test('事件流：确定性失败透出前 emit error，onTurnError 兼容回调仍被调用', async () => {
    const model = new FirstToolThenThrowModel([{ text: 'x' }]);
    const runner = makeRepairRunner(model, { capabilityTools: [repairExplore] });
    const errors: { message: string; where?: string }[] = [];

    await expect(runner.turn('探索站点', { onTurnError: (i) => errors.push(i) })).rejects.toThrow('确定性参数错误');

    const events = runner.events.snapshot();
    const errs = events.filter((e) => e.kind === 'error');
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatchObject({ kind: 'error', where: 'supervisor' });
    expect((errs[0] as { message: string }).message).toContain('确定性参数错误');
    expect(events[events.length - 1]).toMatchObject({ kind: 'turn_finished', failed: true });
    // 兼容适配层：旧回调照常收到同一错误
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('确定性参数错误');
});

test('事件流：参数补发只走旧 onToolCall，不产生第二条 tool_call 事件', async () => {
    const { AIMessageChunk } = await import('@langchain/core/messages');
    const { ChatGenerationChunk } = await import('@langchain/core/outputs');
    class FragmentedToolModel2 extends MockChatModel {
        private streamCalls = 0;
        override async *_streamResponseChunks() {
            this.streamCalls += 1;
            if (this.streamCalls === 1) {
                yield new ChatGenerationChunk({
                    text: '',
                    message: new AIMessageChunk({
                        content: '',
                        tool_calls: [{ name: 'run_command', args: {}, id: 'c1' }],
                        tool_call_chunks: [{ type: 'tool_call_chunk', name: 'run_command', id: 'c1', index: 0, args: '' }],
                    }),
                });
                yield new ChatGenerationChunk({
                    text: '',
                    message: new AIMessageChunk({
                        content: '',
                        tool_call_chunks: [{ type: 'tool_call_chunk', index: 0, args: '{"cmd":"ls' }],
                    }),
                });
                return;
            }
            yield new ChatGenerationChunk({ text: '完成', message: new AIMessageChunk({ content: '完成' }) });
        }
    }
    const runCommand: StructuredToolInterface = tool(async () => 'ok', {
        name: 'run_command',
        description: '执行命令',
        schema: z.object({ cmd: z.string() }),
    });
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model: new FragmentedToolModel2([{ text: '完成' }]),
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        maxHopsPerTurn: 3,
        capabilityTools: [runCommand],
        opsTools: [],
    });

    const toolInfos: { name: string; argsSummary: string }[] = [];
    await runner.turn('跑命令', { onToolCall: (info) => toolInfos.push(info) });

    // 事件流只记首次 tool_call；回合末参数补发维持旧 onToolCall 通道（builder check 决议）
    const events = runner.events.snapshot().filter((e) => e.kind === 'tool_call');
    expect(events).toHaveLength(1);
    expect(toolInfos.length).toBeGreaterThanOrEqual(1);
});

test('事件流：不传 handlers 时事件照常发出、会话不抛', async () => {
    const model = new MockChatModel('好的');
    const runner = makeRepairRunner(model);

    await expect(runner.turn('hi')).resolves.toBeUndefined();

    const kinds = runner.events.snapshot().map((e) => e.kind);
    expect(kinds[0]).toBe('turn_started');
    expect(kinds[kinds.length - 1]).toBe('turn_finished');
});

test('事件流：describeSessionSummary 末尾带最近事件段（/doctor 输入）', async () => {
    const model = new MockChatModel('好的');
    const runner = makeRepairRunner(model);
    await runner.turn('hi');

    const summary = (runner as unknown as { describeSessionSummary(): string }).describeSessionSummary();
    expect(summary).toContain('最近事件');
    expect(summary).toContain('turn_finished');
});
