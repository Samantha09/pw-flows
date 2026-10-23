import { test, expect } from '@playwright/test';
import { appendMessage, appendStreamToken, endStream } from './messages.js';

test('appendMessage 追加消息并返回新数组（不改原数组）', () => {
    const before = appendMessage([], 'system', '就绪');
    const after = appendMessage(before, 'user', '你好');
    expect(before).toHaveLength(1);
    expect(after.map((m) => m.role)).toEqual(['system', 'user']);
    expect(after[1].text).toBe('你好');
});

test('appendStreamToken 续流中气泡，结束后新开气泡', () => {
    let list = appendStreamToken([], '你');
    list = appendStreamToken(list, '好');
    expect(list).toHaveLength(1);
    expect(list[0].text).toBe('你好');
    expect(list[0].streaming).toBe(true);

    list = endStream(list);
    list = appendStreamToken(list, '新回答');
    expect(list).toHaveLength(2);
    expect(list[0].streaming).toBe(false);
    expect(list[1].text).toBe('新回答');
    expect(list[1].streaming).toBe(true);
});

// ── rollOut 静态历史落盘（spec 2026-10-21 §4.4）──

import { rollOut, estimateLines } from './messages.js';

test('estimateLines 按行累计且每段至少一行', () => {
    expect(estimateLines('abc', 10)).toBe(1);
    expect(estimateLines('a\nb\nc', 10)).toBe(3);
    expect(estimateLines('aaaaaaaaaa', 5)).toBe(2);
});

// CJK 宽字符按 2 列计（终端等宽渲染实际占宽，终审 I3）：容量估算偏差会让
// 帧内消息溢出真实行数、最老消息被 ink eraseLines 从滚动缓冲外抹掉
test('estimateLines CJK 宽字符按 2 列计', () => {
    expect(estimateLines('中文a', 4)).toBe(2); // 5 列 → 2 行
    expect(estimateLines('中文', 4)).toBe(1); // 恰满不折行
    expect(estimateLines('中文', 2)).toBe(2); // 4 列 / 2 列宽
    expect(estimateLines('中文', 1)).toBe(3); // 每个宽字符独占折行：2,2/2,4/1
});

test('容量内全部保留', () => {
    const messages = [
        { role: 'user', text: 'a' },
        { role: 'assistant', text: 'b' },
    ] as never;
    const { keep, dropped } = rollOut(messages, 10, 80);
    expect(keep).toHaveLength(2);
    expect(dropped).toHaveLength(0);
});

test('恰满边界：累计 == 容量全保留，超一条最老落盘', () => {
    const messages = [
        { role: 'user', text: 'a' },
        { role: 'user', text: 'b' },
        { role: 'user', text: 'c' },
    ] as never;
    // width=1 → 每条 1 行，容量 3 恰满
    const exact = rollOut(messages, 3, 1);
    expect(exact.keep).toHaveLength(3);
    expect(exact.dropped).toHaveLength(0);

    const over = rollOut(messages, 2, 1);
    expect(over.keep.map((m) => m.text)).toEqual(['b', 'c']);
    expect(over.dropped.map((m) => m.text)).toEqual(['a']);
});

test('单条超长（自身行数超容量）整体落盘', () => {
    const messages = [{ role: 'assistant', text: '很长的正文正文正文' }] as never;
    const { keep, dropped } = rollOut(messages, 2, 1);
    expect(keep).toHaveLength(0);
    expect(dropped).toHaveLength(1);
});
