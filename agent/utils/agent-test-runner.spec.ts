import { test, expect } from '../../fixtures';
import { parsePlaywrightListOutput } from './agent-test-runner';

test('exit 0 → 无失败项', () => {
    expect(parsePlaywrightListOutput('  2 passed (3.1s)', '', 0)).toEqual([]);
});

test('失败时从 list reporter 标题行提取失败项', () => {
    const stdout = `  1) routes/x.spec.ts › 创建应用
    Error: expect(received).toBe(expected)
    Expected: 200
    Received: 500
  2) routes/x.spec.ts › 删除应用
    TimeoutError: locator.click: Timeout 30000ms exceeded.`;
    const failures = parsePlaywrightListOutput(stdout, '', 1);
    expect(failures).toHaveLength(2);
    expect(failures[0].title).toContain('创建应用');
    expect(failures[0].message).toContain('Received: 500');
    expect(failures[1].title).toContain('删除应用');
});

test('无法解析标题行时给出兜底失败项（保证 Debugger 有输入）', () => {
    const failures = parsePlaylistFallback();
    expect(failures).toHaveLength(1);
    expect(failures[0].title).toBe('运行失败');
    expect(failures[0].message).toContain('boom');
});

function parsePlaylistFallback() {
    return parsePlaywrightListOutput('no structured output here', 'Error: boom', 1);
}
