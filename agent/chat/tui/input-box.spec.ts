import React from 'react';
import { test, expect } from '@playwright/test';
import { render } from 'ink-testing-library';
import { InputBox } from './input-box.js';

const h = React.createElement;

/** 等 ink 首次装配（useEffect 里的 raw mode 订阅是异步刷新的，写完立即断言会丢键） */
async function settle(): Promise<void> {
    await new Promise((r) => setTimeout(r, 50));
}

/** 帧去 ANSI：反色光标会把样式码插进文本，打断子串匹配 */
function plain(frame: string | undefined): string {
    return (frame ?? '').replace(/\u001B\[[0-9;]*m/g, '');
}

test('字符输入回显、退格删除、回车提交并清空', async () => {
    const submitted: string[] = [];
    const { stdin, lastFrame } = render(
        h(InputBox, { prompt: '> ', active: true, onSubmit: (l: string) => submitted.push(l), onCtrlC: () => {} })
    );
    await settle();

    stdin.write('h');
    stdin.write('i');
    await expect.poll(() => plain(lastFrame())).toContain('hi');

    stdin.write('\u0008'); // 0x08 退格（部分终端发送）
    await expect.poll(() => plain(lastFrame())).toContain('> h');
    await expect.poll(() => plain(lastFrame())).not.toContain('hi');

    stdin.write('\r'); // 回车提交
    await expect.poll(() => submitted).toEqual(['h']);
    await expect.poll(() => plain(lastFrame())).toContain('> '); // 提交后清空
});

test('左右光标移动后在中间插入字符', async () => {
    const submitted: string[] = [];
    const { stdin, lastFrame } = render(
        h(InputBox, { prompt: '> ', active: true, onSubmit: (l: string) => submitted.push(l), onCtrlC: () => {} })
    );
    await settle();

    stdin.write('ac');
    stdin.write('\u001B[D'); // 光标左移
    stdin.write('b');
    await expect.poll(() => plain(lastFrame())).toContain('abc');

    stdin.write('\r');
    await expect.poll(() => submitted).toEqual(['abc']);
});

test('Ctrl+C 上抛 onCtrlC 且不提交', async () => {
    const submitted: string[] = [];
    let ctrlC = 0;
    const { stdin } = render(
        h(InputBox, { prompt: '> ', active: true, onSubmit: (l: string) => submitted.push(l), onCtrlC: () => ctrlC++ })
    );
    await settle();

    stdin.write('x');
    stdin.write('\u0003'); // Ctrl+C
    await expect.poll(() => ctrlC).toBe(1);
    expect(submitted).toEqual([]);
});

test('多行粘贴：整块提交给 onSubmit（续行语义交由上层解析）', async () => {
    const submitted: string[] = [];
    const { stdin } = render(
        h(InputBox, { prompt: '> ', active: true, onSubmit: (l: string) => submitted.push(l), onCtrlC: () => {} })
    );
    await settle();

    stdin.write('第一行\n第二行\n');
    await expect.poll(() => submitted).toEqual(['第一行\n第二行\n']);
});

test('真实终端 Backspace 发送 0x7F（ink 解析为 delete），须按退格处理删光标前一字符', async () => {
    const { stdin, lastFrame } = render(
        h(InputBox, { prompt: '> ', active: true, onSubmit: () => {}, onCtrlC: () => {} })
    );
    await settle();

    stdin.write('你好');
    await expect.poll(() => plain(lastFrame())).toContain('你好');

    stdin.write('\u007F'); // macOS/iTerm/VS Code 终端 Backspace 默认发 0x7F
    await expect.poll(() => plain(lastFrame())).toContain('> 你');
    await expect.poll(() => plain(lastFrame())).not.toContain('你好');
});

test('↑↓ 翻阅会话历史（提交后向上找回）', async () => {
    const submitted: string[] = [];
    const { stdin, lastFrame } = render(
        h(InputBox, { prompt: '> ', active: true, onSubmit: (l: string) => submitted.push(l), onCtrlC: () => {} })
    );
    await settle();

    stdin.write('第一条');
    stdin.write('\r');
    await expect.poll(() => submitted).toEqual(['第一条']);
    stdin.write('第二条');
    stdin.write('\r');
    await expect.poll(() => submitted).toEqual(['第一条', '第二条']);

    stdin.write('\u001B[A'); // ↑
    await expect.poll(() => plain(lastFrame())).toContain('第二条');
    stdin.write('\u001B[A'); // ↑
    await expect.poll(() => plain(lastFrame())).toContain('第一条');
    stdin.write('\u001B[B'); // ↓
    await expect.poll(() => plain(lastFrame())).toContain('第二条');
    stdin.write('\u001B[B'); // ↓ 回到空草稿
    await expect.poll(() => plain(lastFrame())).toContain('> ');
});

test('Tab 对 / 前缀循环补全（/s → /status → /stop → /status）', async () => {
    const { stdin, lastFrame } = render(
        h(InputBox, { prompt: '> ', active: true, onSubmit: () => {}, onCtrlC: () => {} })
    );
    await settle();

    stdin.write('/s');
    stdin.write('\t');
    await expect.poll(() => plain(lastFrame())).toContain('/status');
    stdin.write('\t');
    await expect.poll(() => plain(lastFrame())).toContain('/stop');
    stdin.write('\t');
    await expect.poll(() => plain(lastFrame())).toContain('/status');
});

test('isActive 活体门控：门关闭时按键被吞（卸载竞态防护，键到达时读活值而非渲染期闭包）', async () => {
    let open = true; // 模拟 controller.mode：键到达那一刻的活值
    const submitted: string[] = [];
    const { stdin, lastFrame } = render(
        h(InputBox, {
            prompt: '> ',
            active: true,
            isActive: () => open,
            onSubmit: (l: string) => submitted.push(l),
            onCtrlC: () => {},
        })
    );
    await settle();

    open = false; // 旧监听器尚未卸载的窗口期：mode 已切换
    stdin.write('y');
    await new Promise((r) => setTimeout(r, 100));
    expect(plain(lastFrame())).not.toContain('y'); // 按键被活体门吞掉

    open = true;
    stdin.write('z');
    await expect.poll(() => plain(lastFrame())).toContain('z');

    stdin.write('\r');
    await expect.poll(() => submitted).toEqual(['z']);
});

test('Ctrl+L 触发 onClearScreen 且不清草稿', async () => {
    let cleared = 0;
    const { stdin, lastFrame } = render(
        h(InputBox, {
            prompt: '> ',
            active: true,
            onSubmit: () => {},
            onCtrlC: () => {},
            onClearScreen: () => cleared++,
        })
    );
    await settle();

    stdin.write('草稿');
    stdin.write('\u000c'); // Ctrl+L
    await expect.poll(() => cleared).toBe(1);
    await expect.poll(() => plain(lastFrame())).toContain('草稿');
});
