/**
 * reduceUiEvent 事件流 → 视图状态归约单测（状态栏/任务列表数据源）。
 */
import { test, expect } from '../../fixtures';
import { createInitialViewState, reduceUiEvent } from './view-state';
import type { UiEvent } from './events';

test('agent_active 改变 activeAgent；重复相同值返回原引用', () => {
    const initial = createInitialViewState();
    expect(initial.activeAgent).toBe('supervisor');
    expect(initial.tasks).toEqual([]);

    const next = reduceUiEvent(initial, { kind: 'agent_active', agent: 'explore' });
    expect(next.activeAgent).toBe('explore');
    expect(next).not.toBe(initial);

    const same = reduceUiEvent(next, { kind: 'agent_active', agent: 'explore' });
    expect(same).toBe(next);
});

test('task_started 追加任务；同 taskId 重复 started 只更新 label 不重复追加', () => {
    let state = createInitialViewState();
    state = reduceUiEvent(state, { kind: 'task_started', taskId: '/a', label: '挖掘 /a' });
    expect(state.tasks).toEqual([{ taskId: '/a', label: '挖掘 /a' }]);

    state = reduceUiEvent(state, { kind: 'task_started', taskId: '/b', label: '挖掘 /b' });
    expect(state.tasks).toHaveLength(2);

    state = reduceUiEvent(state, { kind: 'task_started', taskId: '/a', label: '挖掘 /a（重试）' });
    expect(state.tasks).toHaveLength(2);
    expect(state.tasks.find((t) => t.taskId === '/a')?.label).toBe('挖掘 /a（重试）');
});

test('task_progress 更新对应任务 label，未知 taskId 忽略（返回原引用）', () => {
    let state = createInitialViewState();
    state = reduceUiEvent(state, { kind: 'task_started', taskId: '/a', label: '挖掘 /a' });

    const progressed = reduceUiEvent(state, { kind: 'task_progress', taskId: '/a', label: '挖掘 /a ✓ 1/2' });
    expect(progressed.tasks[0].label).toBe('挖掘 /a ✓ 1/2');

    const unknown = reduceUiEvent(state, { kind: 'task_progress', taskId: '/zzz', label: 'x' });
    expect(unknown).toBe(state);
});

test('task_finished 保留完成行并落最终 label（✓/✗ 可见，终审 I2）；turn_finished 清空全部任务并归位 supervisor', () => {
    let state = createInitialViewState();
    state = reduceUiEvent(state, { kind: 'agent_active', agent: 'explore' });
    state = reduceUiEvent(state, { kind: 'task_started', taskId: '/a', label: '挖掘 /a' });
    state = reduceUiEvent(state, { kind: 'task_started', taskId: '/b', label: '挖掘 /b' });

    // 完成不移除：行保留、label 换成带 ✓/✗ 与进度的最终形态（task_progress 与 finished 背靠背发，
    // ink throttle 会把中间态合并掉——完成瞬间的行就是用户唯一能看到的进度）
    state = reduceUiEvent(state, { kind: 'task_finished', taskId: '/a', ok: true, label: '挖掘 /a ✓（1/2）' });
    expect(state.tasks.map((t) => t.taskId)).toEqual(['/a', '/b']);
    expect(state.tasks[0].label).toBe('挖掘 /a ✓（1/2）');

    // 无 label 的旧发射方：在现有 label 后补 ✓/✗ 标记
    state = reduceUiEvent(state, { kind: 'task_finished', taskId: '/b', ok: false });
    expect(state.tasks[1].label).toBe('挖掘 /b ✗');

    // 未知 id：不新增行（返回原引用）
    const unknown = reduceUiEvent(state, { kind: 'task_finished', taskId: '/zzz', ok: true });
    expect(unknown).toBe(state);

    state = reduceUiEvent(state, { kind: 'turn_finished', failed: false });
    expect(state.tasks).toEqual([]);
    expect(state.activeAgent).toBe('supervisor');
});

test('turn_started 清空上一轮残留完成行（空列表返回原引用）', () => {
    let state = createInitialViewState();
    expect(reduceUiEvent(state, { kind: 'turn_started', input: 'x' })).toBe(state);

    state = reduceUiEvent(state, { kind: 'task_started', taskId: '/a', label: '挖掘 /a' });
    state = reduceUiEvent(state, { kind: 'task_finished', taskId: '/a', ok: true, label: '挖掘 /a ✓（1/1）' });
    state = reduceUiEvent(state, { kind: 'turn_started', input: '下一轮' });
    expect(state.tasks).toEqual([]);
});

test('token/tool_call/error 不改变状态（返回原引用）；turn_started 仅在有待清任务时变更', () => {
    const state = createInitialViewState();
    const events: UiEvent[] = [
        { kind: 'token', text: 'hi' },
        { kind: 'tool_call', agent: 'plan', name: 'plan_tests', argsSummary: '{}' },
        { kind: 'error', message: 'boom', where: 'run' },
    ];
    for (const e of events) {
        expect(reduceUiEvent(state, e)).toBe(state);
    }
});
