import { test, expect } from '../../fixtures';
import { confirmDestructive, safeArgsText, redactArgs } from './tool-guard';

test('safeArgsText 递归脱敏敏感字段，保留非敏感字段', () => {
    const text = safeArgsText({
        headers: { Authorization: 'Bearer TOP_SECRET_TOKEN', 'X-Trace': 'trace-1' },
        body: { password: 'P@ssw0rd', name: 'Demo' },
    });
    expect(text).not.toContain('TOP_SECRET_TOKEN');
    expect(text).not.toContain('P@ssw0rd');
    expect(text).toContain('trace-1');
    expect(text).toContain('Demo');
    expect(text).toContain('***');
});

test('redactArgs 处理数组与嵌套', () => {
    const out = redactArgs({ list: [{ token: 'abc' }, { keep: 1 }] });
    expect(JSON.stringify(out)).not.toContain('abc');
    expect(JSON.stringify(out)).toContain('"keep":1');
});

test('只读/能力工具或 autoApprove 时直接放行（不触发 interrupt）', () => {
    expect(confirmDestructive('appCardExists', {})).toEqual({ rejection: null, remember: false });
    expect(confirmDestructive('explore_sitemap', {})).toEqual({ rejection: null, remember: false });
    expect(confirmDestructive('deleteAllDrawerRulesExceptBuiltin', {}, { autoApprove: true })).toEqual({
        rejection: null,
        remember: false,
    });
});
