/**
 * 输入历史纯逻辑单测（spec 2026-10-21 §4.3）。
 */
import { test, expect } from '@playwright/test';
import { createInputHistory } from './input-history.js';

test('push 后可向上翻阅到最旧，向下回到草稿区', () => {
    const history = createInputHistory();
    history.push('第一条');
    history.push('第二条');
    history.push('第三条');

    expect(history.navigate(-1, '')).toBe('第三条');
    expect(history.navigate(-1, '第三条')).toBe('第二条');
    expect(history.navigate(-1, '第二条')).toBe('第一条');
    // 到顶继续向上停在首条
    expect(history.navigate(-1, '第一条')).toBe('第一条');
});

test('向下翻阅越过最新后回到暂存草稿', () => {
    const history = createInputHistory();
    history.push('a');
    history.push('b');

    history.navigate(-1, '草稿'); // b（离开草稿区，暂存「草稿」）
    history.navigate(-1, 'b'); // a
    expect(history.navigate(1, 'a')).toBe('b');
    expect(history.navigate(1, 'b')).toBe('草稿');
});

test('离开草稿区时暂存草稿，回到草稿区还原', () => {
    const history = createInputHistory();
    history.push('历史一');

    expect(history.navigate(-1, '未提交草稿')).toBe('历史一');
    expect(history.navigate(1, '历史一')).toBe('未提交草稿');
});

test('连续 push 相同文本去重；空 trim 不入栈', () => {
    const history = createInputHistory();
    history.push('x');
    history.push('x');
    history.push('   ');

    expect(history.navigate(-1, '')).toBe('x');
    expect(history.navigate(-1, 'x')).toBe('x'); // 去重后只有一条
});

test('超 cap 丢最旧', () => {
    const history = createInputHistory(3);
    history.push('1');
    history.push('2');
    history.push('3');
    history.push('4'); // 丢 '1'

    expect(history.navigate(-1, '')).toBe('4');
    expect(history.navigate(-1, '4')).toBe('3');
    expect(history.navigate(-1, '3')).toBe('2');
});
