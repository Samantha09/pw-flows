import React from 'react';
import { test, expect } from '@playwright/test';
import { render } from 'ink-testing-library';
import { App } from './app.js';
import type { DisplayMessage } from './messages.js';

const h = React.createElement;

function plain(frame: string | undefined): string {
    return (frame ?? '').replace(/\u001B\[[0-9;]*m/g, '');
}

test('assistant 消息走 Markdown 渲染：标题、代码块、粗体可见', async () => {
    const md = '## 计划\n\n- 步骤一\n\n```ts\nconst a = 1;\n```\n\n结论 **成立**';
    const messages: DisplayMessage[] = [{ role: 'assistant', text: md }];
    const { lastFrame } = render(
        h(App, { messages, prompt: '> ', mode: 'idle', queueLength: 0, activeAgent: 'supervisor', tasks: [], onSubmit: () => {}, onCtrlC: () => {}, onConfirm: () => {} })
    );

    const frame = plain(lastFrame());
    expect(frame).toContain('## 计划');
    expect(frame).toContain('• 步骤一');
    expect(frame).toContain('const a = 1;');
    expect(frame).toContain('结论 ');
    expect(frame).toContain('成立');
});

test('流式气泡带 ▌ 光标，收尾后光标消失', async () => {
    const { lastFrame, rerender } = render(
        h(App, {
            messages: [{ role: 'assistant', text: '正在输入', streaming: true }],
            prompt: '> ',
            mode: 'running',
            queueLength: 0, activeAgent: 'supervisor', tasks: [],
            onSubmit: () => {},
            onCtrlC: () => {},
            onConfirm: () => {},
        })
    );

    await expect.poll(() => plain(lastFrame())).toContain('▌');

    rerender(
        h(App, {
            messages: [{ role: 'assistant', text: '正在输入', streaming: false }],
            prompt: '> ',
            mode: 'idle',
            queueLength: 0, activeAgent: 'supervisor', tasks: [],
            onSubmit: () => {},
            onCtrlC: () => {},
            onConfirm: () => {},
        })
    );
    await expect.poll(() => plain(lastFrame())).not.toContain('▌');
    expect(plain(lastFrame())).toContain('正在输入');
});
