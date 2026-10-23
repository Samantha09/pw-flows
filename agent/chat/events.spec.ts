/**
 * UiEvent 事件流与 EventBus 单测。
 */
import { test, expect } from '../../fixtures';
import { createEventBus, formatRecentEvents } from './events';
import type { UiEvent } from './events';

test('emit 按订阅顺序分发给所有监听器，unsubscribe 后不再收到', () => {
    const bus = createEventBus();
    const receivedA: UiEvent[] = [];
    const receivedB: UiEvent[] = [];
    const unsubscribeA = bus.subscribe((e) => receivedA.push(e));
    bus.subscribe((e) => receivedB.push(e));

    const e1: UiEvent = { kind: 'turn_started', input: '你好' };
    const e2: UiEvent = { kind: 'turn_finished', failed: false };
    bus.emit(e1);
    bus.emit(e2);

    expect(receivedA).toEqual([e1, e2]);
    expect(receivedB).toEqual([e1, e2]);

    unsubscribeA();
    bus.emit(e1);
    expect(receivedA).toHaveLength(2);
    expect(receivedB).toHaveLength(3);
});

test('单个监听器抛错被隔离，其他监听器与后续 emit 不受影响', () => {
    const bus = createEventBus();
    const received: UiEvent[] = [];
    bus.subscribe(() => {
        throw new Error('监听器爆炸');
    });
    bus.subscribe((e) => received.push(e));

    const e: UiEvent = { kind: 'token', text: 'hi' };
    expect(() => bus.emit(e)).not.toThrow();
    expect(received).toEqual([e]);
    expect(() => bus.emit(e)).not.toThrow();
    expect(received).toEqual([e, e]);
});

test('snapshot 只保留最近 maxBuffer 条', () => {
    const bus = createEventBus(3);
    for (let i = 0; i < 5; i++) {
        bus.emit({ kind: 'token', text: `t${i}` });
    }
    const snapshot = bus.snapshot();
    expect(snapshot).toHaveLength(3);
    expect(snapshot.map((e) => (e as { text: string }).text)).toEqual(['t2', 't3', 't4']);
});

test('formatRecentEvents 输出逐条中文摘要且截断到 max 条', () => {
    const events: UiEvent[] = [
        { kind: 'turn_started', input: '探索站点' },
        { kind: 'agent_active', agent: 'explore' },
        { kind: 'tool_call', agent: 'explore', name: 'scout', argsSummary: '{"url":"/a"}' },
        { kind: 'task_finished', taskId: '/a', ok: true },
    ];
    const text = formatRecentEvents(events, 3);
    const lines = text.split('\n');
    // 4 条截到 3 条：最旧的 turn_started 被丢弃
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('agent_active');
    expect(lines[0]).toContain('explore');
    expect(lines[1]).toContain('scout');
    expect(lines[2]).toContain('task_finished');
    expect(text).not.toContain('turn_started');
});
