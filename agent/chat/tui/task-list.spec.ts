/**
 * TaskList 任务列表组件测试（spec 2026-10-21 §4.2）。
 */
import React from 'react';
import { test, expect } from '@playwright/test';
import { render } from 'ink-testing-library';
import { TaskList } from './task-list.js';
import type { TaskItem } from '../view-state.js';

const h = React.createElement;

function plain(frame: string | undefined): string {
    return (frame ?? '').replace(/\u001B\[[0-9;]*m/g, '');
}

test('空任务列表渲染无内容', () => {
    const { lastFrame } = render(h(TaskList, { tasks: [] }));
    expect(plain(lastFrame())).not.toContain('⣿');
});

test('2 条任务渲染两行', () => {
    const tasks: TaskItem[] = [
        { taskId: '/a', label: '挖掘 /a ✓（1/2）' },
        { taskId: '/b', label: '挖掘 /b' },
    ];
    const { lastFrame } = render(h(TaskList, { tasks }));
    const frame = plain(lastFrame());
    expect(frame).toContain('挖掘 /a ✓（1/2）');
    expect(frame).toContain('挖掘 /b');
});

test('5 条任务只渲染 3 行并折叠剩余计数', () => {
    const tasks: TaskItem[] = ['t1', 't2', 't3', 't4', 't5'].map((id) => ({ taskId: id, label: `任务 ${id}` }));
    const { lastFrame } = render(h(TaskList, { tasks }));
    const frame = plain(lastFrame());
    expect(frame).toContain('任务 t1');
    expect(frame).toContain('任务 t3');
    expect(frame).not.toContain('任务 t4');
    expect(frame).toContain('…还有 2 条');
});
