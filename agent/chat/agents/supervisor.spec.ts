/**
 * supervisor 组装相关测试：最小骨架冒烟（Task 1）、工具分组与整图装配（Task 6）。
 * 全部用 MockChatModel + 注入 stub 工具，不进真浏览器、不调真模型。
 */
import { test, expect } from '../../../fixtures';
import { z } from 'zod';
import { tool } from '@langchain/core/tools';
import { HumanMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { createSupervisor } from '@langchain/langgraph-supervisor';
import { MockChatModel } from '../../llm/mock-chat-model';

test('最小骨架：supervisor 经 handoff 把回合交给子 Agent 并收回', async () => {
    const ping = tool(async () => 'pong', {
        name: 'ping',
        description: '回声',
        schema: z.object({}),
    });
    const worker = createReactAgent({
        llm: new MockChatModel([{ toolCalls: [{ id: 't1', name: 'ping', args: {} }] }, { text: '工人干完了' }]),
        tools: [ping],
        name: 'worker',
    });
    const supervisor = createSupervisor({
        agents: [worker],
        llm: new MockChatModel([{ toolCalls: [{ id: 'h1', name: 'transfer_to_worker', args: {} }] }, { text: '收工' }]),
    });
    const graph = supervisor.compile();

    const out = (await graph.invoke({ messages: [new HumanMessage('开始')] })) as { messages: BaseMessage[] };

    expect(String(out.messages[out.messages.length - 1].content)).toContain('收工');
});

// ---- Task 6：工具分组与整图装配 ----
import { MemorySaver } from '@langchain/langgraph';
import type { AgentState } from '../../state';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { ChatStateAnnotation } from '../state';
import { partitionTools, selectWorkerTools, buildAgentGraph } from './supervisor';
import { isDestructiveTool } from '../capability-tools';

const mkTool = (name: string): StructuredToolInterface =>
    tool(async () => 'ok', { name, description: `工具 ${name}`, schema: z.object({}) });

const AGENT_ENV = { goal: 'g' } as never as AgentState;

test('partitionTools：只提取 explore 节点覆盖，其余不再分组', () => {
    const groups = partitionTools([
        mkTool('explore_sitemap'),
        mkTool('mine_page'),
        mkTool('scout'),
        mkTool('plan_tests'),
        mkTool('run_tests'),
        mkTool('restart_browser'),
    ]);
    expect([...groups.exploreOverrides.keys()].sort()).toEqual(['explore_sitemap', 'mine_page', 'scout']);
    // 新语义：ToolGroups 不再持有 plan/run/diagnose 排他分组
    expect(Object.keys(groups).sort()).toEqual(['exploreOverrides']);
});

test('partitionTools：未登记名字不再抛「无法分类」（工具全局可见，spec 2026-10-22）', () => {
    expect(() => partitionTools([mkTool('echo')])).not.toThrow();
    expect([...partitionTools([mkTool('echo')]).exploreOverrides.keys()]).toEqual([]);
});

test('selectWorkerTools：全量非 explore 工具进 worker 共享集（含只读与破坏性）', () => {
    const names = ['plan_tests', 'generate_code', 'run_tests', 'repair_failures', 'appCardExists', 'discoverAppInterfaces', 'addApp', 'restart_browser', 'read_agent_log', 'get_session_state', 'reset_conversation', 'rerun_last_turn', 'read_file', 'analyze_screenshot', 'execute_script', 'write_file'];
    const all = [...names.map(mkTool), mkTool('explore_sitemap'), mkTool('scout'), mkTool('mine_page')];
    const workerTools = selectWorkerTools(all);
    expect(workerTools.map((t) => t.name).sort()).toEqual(names.sort());
    // explore 能力只进节点覆盖，不进 worker 集
    expect(workerTools.some((t) => t.name === 'explore_sitemap')).toBe(false);
    // 共享同一引用（三 worker 传同一数组）
    expect(workerTools[0]).toBe(all.find((t) => t.name === workerTools[0].name));
});

test('partitionTools：未登记名字仍视为破坏性（确认门兜底不变）', () => {
    expect(isDestructiveTool('echo')).toBe(true); // 未登记 = 破坏性，runner 层确认门拦截
});

test('partitionTools：诊断工具不再单列分组，与其他工具一样进全量 worker 集', () => {
    const workerTools = selectWorkerTools([
        mkTool('read_agent_log'),
        mkTool('get_session_state'),
        mkTool('reset_conversation'),
        mkTool('rerun_last_turn'),
    ]);
    expect(workerTools.map((t) => t.name).sort()).toEqual([
        'get_session_state',
        'read_agent_log',
        'rerun_last_turn',
        'reset_conversation',
    ]);
});

test('buildAgentGraph：编译产物可 invoke，supervisor 经 handoff 驱动 exploreAgent 入口', async () => {
    const calls: string[] = [];
    const exploreTool = tool(
        async () => {
            calls.push('explore_sitemap');
            return '发现 1 个页面';
        },
        { name: 'explore_sitemap', description: '探索', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_exploreagent', args: {} }] },
        { text: '探索完成' },
    ]);
    const graph = buildAgentGraph({
        model,
        tools: [exploreTool],
        stateSchema: ChatStateAnnotation,
        sharedState: AGENT_ENV,
        page: { current: {} as never },
        checkpointer: new MemorySaver(),
    });
    const out = (await graph.invoke({ messages: [new HumanMessage('开始')], goal: 'g' }, { configurable: { thread_id: 't-handoff' } })) as {
        messages: BaseMessage[];
    };
    expect(calls).toEqual(['explore_sitemap']);
    expect(String(out.messages[out.messages.length - 1].content)).toContain('探索完成');
});

test('工具全局可见（spec 2026-10-22）：planAgent 可直接调用 run_tests 且执行成功', async () => {
    const calls: string[] = [];
    const runTests = tool(
        async () => {
            calls.push('run_tests');
            return '测试通过';
        },
        { name: 'run_tests', description: '跑测', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_planagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'run_tests', args: {} }] }, // 全局可见后 planAgent 也挂此工具
        { text: '已代为跑测' },
    ]);
    const graph = buildAgentGraph({
        model,
        tools: [mkTool('plan_tests'), runTests],
        stateSchema: ChatStateAnnotation,
        sharedState: AGENT_ENV,
        page: { current: {} as never },
        checkpointer: new MemorySaver(),
    });
    const out = (await graph.invoke({ messages: [new HumanMessage('跑测')], goal: 'g' }, { configurable: { thread_id: 't-rf1' } })) as {
        messages: BaseMessage[];
    };
    expect(calls).toEqual(['run_tests']); // 工具真实执行，而非「未挂载」报错回喂
    expect(out.messages.some((m) => String(m.content).includes('已代为跑测'))).toBe(true);
});

test('buildAgentGraph：supervisor 可 handoff 到 diagnoseAgent 并用诊断工具', async () => {
    const calls: string[] = [];
    const logTool = tool(
        async () => {
            calls.push('read_agent_log');
            return '日志：400 reasoning_content';
        },
        { name: 'read_agent_log', description: '读日志', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_diagnoseagent', args: {} }] },
        { toolCalls: [{ id: 'd1', name: 'read_agent_log', args: { keyword: '400' } }] },
        { text: '根因：历史 thinking 块未转 reasoning_content。修复建议：已发送。' },
    ]);
    const graph = buildAgentGraph({
        model,
        tools: [logTool],
        stateSchema: ChatStateAnnotation,
        sharedState: AGENT_ENV,
        page: { current: {} as never },
        checkpointer: new MemorySaver(),
    });
    const out = (await graph.invoke({ messages: [new HumanMessage('排查一下')], goal: 'g' }, {
        configurable: { thread_id: 't-diag' },
    })) as { messages: BaseMessage[] };
    expect(calls).toEqual(['read_agent_log']);
    expect(out.messages.some((m) => String(m.content).includes('根因'))).toBe(true);
});

test('buildAgentGraph：diagnoseAgent 也可用 restart_browser（scaffold 组间共享，终审 I-1）', async () => {
    const calls: string[] = [];
    const restartTool = tool(
        async () => {
            calls.push('restart_browser');
            return '浏览器已重启';
        },
        { name: 'restart_browser', description: '重启浏览器', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_diagnoseagent', args: {} }] },
        { toolCalls: [{ id: 'r1', name: 'restart_browser', args: {} }] },
        { text: '浏览器会话已重建，诊断结论：页面上下文过期。' },
    ]);
    const graph = buildAgentGraph({
        model,
        tools: [restartTool],
        stateSchema: ChatStateAnnotation,
        sharedState: AGENT_ENV,
        page: { current: {} as never },
        checkpointer: new MemorySaver(),
    });
    const out = (await graph.invoke({ messages: [new HumanMessage('浏览器断了，排查一下')], goal: 'g' }, {
        configurable: { thread_id: 't-diag-restart' },
    })) as { messages: BaseMessage[] };
    // spec §2：restart_browser 是 diagnoseAgent 的修复手段之一；
    // 修复前它只在 run 组，diagnoseAgent 调用会收到「工具不存在」报错
    expect(calls).toEqual(['restart_browser']);
    expect(out.messages.some((m) => String(m.content).includes('诊断结论'))).toBe(true);
});
