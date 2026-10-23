import React from 'react';
import { test, expect } from '@playwright/test';
import { render } from 'ink-testing-library';
import { App } from './app.js';
import type { DisplayMessage } from './messages.js';

const h = React.createElement;

const MESSAGES: DisplayMessage[] = [
    { role: 'user', text: '帮我探索站点' },
    { role: 'tool', text: '⚙ explore_sitemap {}' },
    { role: 'assistant', text: '发现 3 个页面' },
];

/** 帧去 ANSI（与 input-box.spec 同理） */
function plain(frame: string | undefined): string {
    return (frame ?? '').replace(/\u001B\[[0-9;]*m/g, '');
}

/** 等 ink 输入链路装配（同 input-box.spec） */
async function settle(): Promise<void> {
    await new Promise((r) => setTimeout(r, 50));
}

test('已归档消息经 Static 渲染进终端滚动缓冲（spec §4.4，ink 原生落盘路径）', async () => {
    const { lastFrame } = render(
        h(App, {
            messages: [{ role: 'assistant', text: '最新回答' }],
            archived: [{ role: 'user', text: '旧问题' }],
            prompt: 'pw-flows> ',
            mode: 'idle',
            queueLength: 0, activeAgent: 'supervisor', tasks: [],
            onSubmit: () => {},
            onCtrlC: () => {},
            onConfirm: () => {},
        })
    );

    await settle();
    const frame = plain(lastFrame());
    expect(frame).toContain('旧问题'); // Static 归档区
    expect(frame).toContain('最新回答'); // 活动帧
});

test('渲染消息列表、提示符与状态栏；提交一行触发 onSubmit', async () => {
    const submitted: string[] = [];
    const { stdin, lastFrame } = render(
        h(App, {
            messages: MESSAGES,
            prompt: 'pw-flows> ',
            mode: 'idle',
            queueLength: 0, activeAgent: 'supervisor', tasks: [],
            onSubmit: (l: string) => submitted.push(l),
            onCtrlC: () => {},
            onConfirm: () => {},
        })
    );

    await settle();
    const frame = plain(lastFrame());
    expect(frame).toContain('帮我探索站点');
    expect(frame).toContain('explore_sitemap');
    expect(frame).toContain('发现 3 个页面');
    expect(frame).toContain('pw-flows> ');
    expect(frame).toContain('就绪');

    stdin.write('探索');
    stdin.write('\r');
    await expect.poll(() => submitted).toEqual(['探索']);
});

test('运行态状态栏显示运行中与队列数；Ctrl+C 走 onCtrlC 回调', async () => {
    let ctrlC = 0;
    const { stdin, lastFrame } = render(
        h(App, { messages: [], prompt: 'pw-flows> ', mode: 'running', queueLength: 2, activeAgent: 'supervisor', tasks: [], onSubmit: () => {}, onCtrlC: () => ctrlC++, onConfirm: () => {} })
    );

    await settle();
    await expect.poll(() => plain(lastFrame())).toContain('运行中');
    await expect.poll(() => plain(lastFrame())).toContain('队列 2 条');

    stdin.write('\u0003');
    await expect.poll(() => ctrlC).toBe(1);
});

test('确认态渲染 ConfirmDialog（问题文本 + 答复回传），不渲染输入框', async () => {
    const answers: (boolean | 'always')[] = [];
    const submitted: string[] = [];
    const { stdin, lastFrame } = render(
        h(App, {
            messages: [],
            prompt: '确认执行命令：git push --force？',
            mode: 'confirming',
            queueLength: 0, activeAgent: 'supervisor', tasks: [],
            onSubmit: (l: string) => submitted.push(l),
            onCtrlC: () => {},
            onConfirm: (a) => answers.push(a),
        })
    );

    await settle();
    const frame = plain(lastFrame());
    expect(frame).toContain('确认执行命令：git push --force？');
    expect(frame).toContain('等待确认');
    expect(frame).not.toContain('pw-flows> '); // 输入框让位给对话框

    stdin.write('y');
    await expect.poll(() => answers).toEqual([true]);
    expect(submitted).toEqual([]); // 确认答复不走消息提交
});

test('状态栏随模式切换操作提示：运行中提示打断，确认态提示 y/n', async () => {
    const { lastFrame, rerender } = render(
        h(App, { messages: [], prompt: 'pw-flows> ', mode: 'running', queueLength: 0, activeAgent: 'supervisor', tasks: [], onSubmit: () => {}, onCtrlC: () => {}, onConfirm: () => {} })
    );
    await settle();
    expect(plain(lastFrame())).toContain('Ctrl+C 打断');

    rerender(
        h(App, { messages: [], prompt: '确认？', mode: 'confirming', queueLength: 0, activeAgent: 'supervisor', tasks: [], onSubmit: () => {}, onCtrlC: () => {}, onConfirm: () => {} })
    );
    await expect.poll(() => plain(lastFrame())).toContain('y/n 答复');
});

test('确认态 Ctrl+C 走 onCtrlC（controller 拒绝确认），不产生 y/n 答复', async () => {
    let ctrlC = 0;
    const answers: (boolean | 'always')[] = [];
    const { stdin } = render(
        h(App, {
            messages: [],
            prompt: '确认？',
            mode: 'confirming',
            queueLength: 0, activeAgent: 'supervisor', tasks: [],
            onSubmit: () => {},
            onCtrlC: () => ctrlC++,
            onConfirm: (a) => answers.push(a),
        })
    );
    await settle();
    stdin.write('\u0003');
    await expect.poll(() => ctrlC).toBe(1);
    expect(answers).toEqual([]);
});

test('状态栏显示当前 Agent 与目标站点（截断到 30 字符）', async () => {
    const { lastFrame } = render(
        h(App, {
            messages: [],
            prompt: 'pw-flows> ',
            mode: 'running',
            queueLength: 0,
            activeAgent: 'explore',
            tasks: [],
            targetUrl: 'http://very-long-host-name.example.com/console/users',
            onSubmit: () => {},
            onCtrlC: () => {},
            onConfirm: () => {},
        })
    );

    await settle();
    const frame = plain(lastFrame());
    expect(frame).toContain('Agent: explore');
    expect(frame).toContain('站点: http://very-long-host-name.ex…');
});

test('有活动任务时任务列表出现在状态栏上方', async () => {
    const { lastFrame } = render(
        h(App, {
            messages: [],
            prompt: 'pw-flows> ',
            mode: 'running',
            queueLength: 0,
            activeAgent: 'explore',
            tasks: [
                { taskId: '/a', label: '挖掘 /a ✓（1/2）' },
                { taskId: '/b', label: '挖掘 /b' },
            ],
            onSubmit: () => {},
            onCtrlC: () => {},
            onConfirm: () => {},
        })
    );

    await settle();
    const frame = plain(lastFrame());
    expect(frame).toContain('⣿ 挖掘 /a ✓（1/2）');
    expect(frame).toContain('⣿ 挖掘 /b');
    expect(frame).toContain('Agent: explore');
});

test('Ctrl+L 经 App 透传 onClearScreen 到输入框', async () => {
    let cleared = 0;
    const { stdin } = render(
        h(App, {
            messages: [],
            prompt: 'pw-flows> ',
            mode: 'idle',
            queueLength: 0,
            activeAgent: 'supervisor',
            tasks: [],
            onSubmit: () => {},
            onCtrlC: () => {},
            onConfirm: () => {},
            onClearScreen: () => cleared++,
        })
    );

    await settle();
    stdin.write('\u000c');
    await expect.poll(() => cleared).toBe(1);
});
