// diagnose-tools 单测：读日志/会话状态只读工具、经 hooks 的修复动作、缺 hooks 分支。
// 全部本地文件与内存 stub，不触网络与浏览器。
import { test, expect } from '../../fixtures';
import { writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { buildDiagnoseTools } from './diagnose-tools';
import type { DiagnoseHooks } from './diagnose-tools';

test('read_agent_log：tail 最近 N 行并按关键字过滤', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'diag-'));
    const logPath = join(dir, 'agent-run.log');
    writeFileSync(logPath, ['第一行 ok', '第二行 400 炸了', '第三行 400 又炸', '第四行 ok'].join('\n') + '\n');
    const tools = buildDiagnoseTools(undefined, { logPath });
    const read = tools.find((t) => t.name === 'read_agent_log')!;

    const all = await read.invoke({ tailLines: 3 });
    expect(String(all)).toContain('第二行');
    expect(String(all)).not.toContain('第一行');

    const filtered = await read.invoke({ keyword: '400', tailLines: 10 });
    expect(String(filtered)).toContain('第二行');
    expect(String(filtered)).toContain('第三行');
    expect(String(filtered)).not.toContain('第四行');
});

test('read_agent_log：文件缺失返回中文说明，不抛错', async () => {
    const tools = buildDiagnoseTools(undefined, { logPath: join(tmpdir(), '不存在目录-x', 'agent-run.log') });
    const read = tools.find((t) => t.name === 'read_agent_log')!;
    const out = await read.invoke({ tailLines: 10 });
    expect(String(out)).toContain('日志文件不存在');
});

test('get_session_state：返回注入的会话摘要', async () => {
    const tools = buildDiagnoseTools(undefined, { sessionSummary: () => '会话状态：测试摘要' });
    const state = tools.find((t) => t.name === 'get_session_state')!;
    expect(String(await state.invoke({}))).toContain('测试摘要');
});

test('reset_conversation / rerun_last_turn：hooks 被调一次；缺 hooks 返回不支持说明', async () => {
    const calls: string[] = [];
    const hooks: DiagnoseHooks = {
        resetConversation: () => {
            calls.push('reset');
        },
        rerunLastTurn: () => {
            calls.push('rerun');
        },
    };
    const withHooks = buildDiagnoseTools(hooks, {});
    await withHooks.find((t) => t.name === 'reset_conversation')!.invoke({});
    await withHooks.find((t) => t.name === 'rerun_last_turn')!.invoke({});
    expect(calls).toEqual(['reset', 'rerun']);

    const without = buildDiagnoseTools(undefined, {});
    expect(String(await without.find((t) => t.name === 'reset_conversation')!.invoke({}))).toContain('不支持');
    expect(String(await without.find((t) => t.name === 'rerun_last_turn')!.invoke({}))).toContain('不支持');
});

test('工具名登记完整：读 2 + 修 2', () => {
    const tools = buildDiagnoseTools(undefined, {});
    expect(tools.map((t) => t.name).sort()).toEqual(
        ['get_session_state', 'read_agent_log', 'reset_conversation', 'rerun_last_turn'].sort()
    );
});
