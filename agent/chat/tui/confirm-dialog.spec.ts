import React from 'react';
import { test, expect } from '@playwright/test';
import { render } from 'ink-testing-library';
import { ConfirmDialog } from './confirm-dialog.js';
import type { ConfirmAnswer } from '../tool-guard.js';

const h = React.createElement;

function plain(frame: string | undefined): string {
    return (frame ?? '').replace(/\u001B\[[0-9;]*m/g, '');
}

async function settle(): Promise<void> {
    await new Promise((r) => setTimeout(r, 50));
}

test('isActive 活体门控：门关闭时 y 不触发 onAnswer（卸载竞态防护）', async () => {
    let open = true;
    let answered: ConfirmAnswer | undefined;
    const { stdin } = render(
        h(ConfirmDialog, {
            question: '确认执行 x？',
            onAnswer: (a: ConfirmAnswer) => (answered = a),
            onCtrlC: () => {},
            isActive: () => open,
        })
    );
    await settle();

    open = false; // 旧监听器残留窗口：mode 已离开 confirming
    stdin.write('y');
    await new Promise((r) => setTimeout(r, 100));
    expect(answered).toBeUndefined();

    open = true;
    stdin.write('y');
    await expect.poll(() => answered).toBe(true);
});

test('渲染问题文本（提示由 question 自带，dialog 不再拼接）', async () => {
    // 长问题换行时拼接 hint 会插进参数中间（实测显示串行）：hint 由 tool-guard 按 rememberable 生成进 question
    const { lastFrame } = render(
        h(ConfirmDialog, { question: '确认执行 rm -rf？[y 确认 / n 取消 / a 记住允许] ', onAnswer: () => {}, onCtrlC: () => {} })
    );
    await settle();
    const frame = plain(lastFrame());
    expect(frame).toContain('确认执行 rm -rf？');
    expect(frame).toContain('[y 确认 / n 取消 / a 记住允许]');
});

test('y 或 Enter 接受，n 或 Esc 拒绝，a 记住允许，其余键忽略', async () => {
    const answers: ConfirmAnswer[] = [];
    const { stdin, unmount } = render(h(ConfirmDialog, { question: 'q', onAnswer: (a) => answers.push(a), onCtrlC: () => {} }));

    await settle();
    stdin.write('x'); // 忽略
    await settle();
    expect(answers).toEqual([]);

    stdin.write('y');
    await expect.poll(() => answers).toEqual([true]);

    stdin.write('\r'); // Enter 也接受
    await expect.poll(() => answers).toEqual([true, true]);

    stdin.write('n');
    await expect.poll(() => answers).toEqual([true, true, false]);

    stdin.write('\u001B'); // Esc 拒绝
    await expect.poll(() => answers).toEqual([true, true, false, false]);

    stdin.write('a'); // 记住允许
    await expect.poll(() => answers).toEqual([true, true, false, false, 'always']);
    unmount();
});
