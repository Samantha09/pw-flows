/**
 * / 命令 Tab 补全纯逻辑单测（spec 2026-10-21 §4.3）。
 */
import { test, expect } from '@playwright/test';
import { commandCandidates, COMMANDS } from './command-complete.js';

test("'/' 开头且无空格时返回前缀匹配的命令（字典序，不含斜杠）", () => {
    expect(commandCandidates('/h')).toEqual(['help']);
    expect(commandCandidates('/s')).toEqual(['status', 'stop']);
    expect(commandCandidates('/help')).toEqual(['help']);
});

test('非 / 开头或含空格的输入返回空', () => {
    expect(commandCandidates('h')).toEqual([]);
    expect(commandCandidates('/t x')).toEqual([]);
    expect(commandCandidates('')).toEqual([]);
});

test('COMMANDS 覆盖全部内建命令', () => {
    for (const name of ['help', 'status', 'target', 'tools', 'doctor', 'reset', 'login', 'stop', 'clear', 'exit', 'interrupt', 'quit']) {
        expect(COMMANDS).toContain(name);
    }
});
