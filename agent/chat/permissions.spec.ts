// permissions 单测：双文件加载、内置默认放行集、模式匹配、复合命令逃逸防护、fail-closed。
// 「记住允许」增量：args 子集规则、derive/serialize/record、精确规则匹配顺序。
// 全部临时目录真实文件 IO，不触网络。
import { test, expect } from '../../fixtures';
import { mkdtempSync, writeFileSync, readFileSync, chmodSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
    BUILTIN_ALLOW_RULES,
    loadPermissionRules,
    isAllowed,
    isCompoundCommand,
    deriveAllowRules,
    serializeAllowRule,
    recordPermissionRule,
} from './permissions';

test('loadPermissionRules：双文件并集，local 与共享文件规则合并', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-'));
    writeFileSync(join(dir, 'agent.permissions.json'), JSON.stringify({ allow: ['read_file', 'execute_script(git status *)'] }));
    writeFileSync(join(dir, 'agent.permissions.local.json'), JSON.stringify({ allow: ['reset_conversation'] }));
    const rules = loadPermissionRules(dir);
    const tools = rules.map((r) => (r.pattern ? `${r.tool}(${r.pattern})` : r.tool));
    expect(tools).toContain('read_file');
    expect(tools).toContain('execute_script(git status *)');
    expect(tools).toContain('reset_conversation');
});

test('loadPermissionRules：缺文件返回内置集（不为空、不抛错）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-'));
    const rules = loadPermissionRules(dir);
    expect(rules.length).toBeGreaterThan(0);
    expect(rules).toEqual(expect.arrayContaining(BUILTIN_ALLOW_RULES));
});

test('loadPermissionRules：坏 JSON / 非法结构 / 非 execute_script 参数模式 抛中文错', () => {
    const badJson = mkdtempSync(join(tmpdir(), 'perm-'));
    writeFileSync(join(badJson, 'agent.permissions.json'), '{ 不是json');
    expect(() => loadPermissionRules(badJson)).toThrow(/权限配置解析失败/);

    const badShape = mkdtempSync(join(tmpdir(), 'perm-'));
    writeFileSync(join(badShape, 'agent.permissions.json'), JSON.stringify({ allow: 'read_file' }));
    expect(() => loadPermissionRules(badShape)).toThrow(/权限配置解析失败/);

    const badRule = mkdtempSync(join(tmpdir(), 'perm-'));
    writeFileSync(join(badRule, 'agent.permissions.local.json'), JSON.stringify({ allow: ['run_tests(./a.spec.ts)'] }));
    expect(() => loadPermissionRules(badRule)).toThrow(/权限配置解析失败/);
});

test('isAllowed：工具级精确名放行，其他工具不放行', () => {
    const rules = [{ tool: 'reset_conversation' }];
    expect(isAllowed('reset_conversation', {}, rules)).toBe(true);
    expect(isAllowed('execute_script', { command: 'x' }, rules)).toBe(false);
});

test('isAllowed：前缀模式命中 command 开头，近邻命令不命中', () => {
    const rules = [{ tool: 'execute_script', pattern: 'npx tsc *' }];
    expect(isAllowed('execute_script', { command: 'npx tsc --noEmit' }, rules)).toBe(true);
    expect(isAllowed('execute_script', { command: 'npx tsx a.ts' }, rules)).toBe(false);
    expect(isAllowed('execute_script', { command: 'npx tsc' }, rules)).toBe(false); // 前缀含尾空格，无参数不命中
});

test('isAllowed：无星号为精确 command 匹配', () => {
    const rules = [{ tool: 'execute_script', pattern: 'pwd' }];
    expect(isAllowed('execute_script', { command: 'pwd' }, rules)).toBe(true);
    expect(isAllowed('execute_script', { command: 'pwdx' }, rules)).toBe(false);
});

test('isAllowed：无空格星号按 spec 为字面量精确匹配（npx tsc* 不是前缀）', () => {
    const rules = [{ tool: 'execute_script', pattern: 'npx tsc*' }];
    expect(isAllowed('execute_script', { command: 'npx tsc --noEmit' }, rules)).toBe(false);
    expect(isAllowed('execute_script', { command: 'npx tsc*' }, rules)).toBe(true);
});

test('isAllowed：command 缺失或非字符串不匹配', () => {
    const rules = [{ tool: 'execute_script', pattern: 'ls *' }];
    expect(isAllowed('execute_script', {}, rules)).toBe(false);
    expect(isAllowed('execute_script', { command: 42 }, rules)).toBe(false);
});

test('isAllowed：空规则恒 false', () => {
    expect(isAllowed('read_file', {}, [])).toBe(false);
});

test('isCompoundCommand：shell 元字符任一即复合', () => {
    for (const cmd of ['git status && rm -rf /', 'a; b', 'a | b', 'a > f', 'a < f', 'a `b`', 'a $(b)', 'a\nb', 'a\rb']) {
        expect(isCompoundCommand(cmd)).toBe(true);
    }
    expect(isCompoundCommand('git status --short')).toBe(false);
    expect(isCompoundCommand('npx tsc --noEmit')).toBe(false);
});

test('复合命令不享受前缀放行（防 git status && rm -rf 逃逸）', () => {
    const rules = [{ tool: 'execute_script', pattern: 'git status *' }];
    expect(isAllowed('execute_script', { command: 'git status && rm -rf /' }, rules)).toBe(false);
    expect(isAllowed('execute_script', { command: 'git status; echo x' }, rules)).toBe(false);
    expect(isAllowed('execute_script', { command: 'git status --short' }, rules)).toBe(true);
});

test('内置集生效：无配置文件时只读操作放行、写操作不放行', () => {
    expect(isAllowed('read_file', { path: 'a.ts' }, BUILTIN_ALLOW_RULES)).toBe(true);
    expect(isAllowed('read_agent_log', {}, BUILTIN_ALLOW_RULES)).toBe(true);
    expect(isAllowed('analyze_screenshot', { question: 'x' }, BUILTIN_ALLOW_RULES)).toBe(true);
    expect(isAllowed('execute_script', { command: 'ls' }, BUILTIN_ALLOW_RULES)).toBe(true);
    expect(isAllowed('execute_script', { command: 'ls -la' }, BUILTIN_ALLOW_RULES)).toBe(true);
    expect(isAllowed('execute_script', { command: 'git status --short' }, BUILTIN_ALLOW_RULES)).toBe(true);
    expect(isAllowed('execute_script', { command: 'cat README.md' }, BUILTIN_ALLOW_RULES)).toBe(true);
    expect(isAllowed('execute_script', { command: 'npx tsc --noEmit' }, BUILTIN_ALLOW_RULES)).toBe(true);
    expect(isAllowed('execute_script', { command: 'npx tsc --noEmit -p tsconfig.json' }, BUILTIN_ALLOW_RULES)).toBe(true);
    expect(isAllowed('execute_script', { command: 'rm -rf dist' }, BUILTIN_ALLOW_RULES)).toBe(false);
    expect(isAllowed('execute_script', { command: 'git push' }, BUILTIN_ALLOW_RULES)).toBe(false);
    expect(isAllowed('write_file', { path: 'a', content: 'x' }, BUILTIN_ALLOW_RULES)).toBe(false);
    // 单命令写原语：不含 shell 元字符也能破坏，前缀规则必须不放行（终审 C-1/I-1/I-2）
    expect(isAllowed('execute_script', { command: 'find . -delete' }, BUILTIN_ALLOW_RULES)).toBe(false);
    expect(isAllowed('execute_script', { command: 'find . -exec rm -rf {} +' }, BUILTIN_ALLOW_RULES)).toBe(false);
    expect(isAllowed('execute_script', { command: 'git branch -D feature-x' }, BUILTIN_ALLOW_RULES)).toBe(false);
    expect(isAllowed('execute_script', { command: 'npx tsc --outFile agent/chat/runner.ts x.ts' }, BUILTIN_ALLOW_RULES)).toBe(false);
    expect(isAllowed('execute_script', { command: 'npx tsc' }, BUILTIN_ALLOW_RULES)).toBe(false);
});

test('内置集白名单断言：每条 pattern 首令牌必须属于明确只读清单（denylist 不可靠，终审 I-3）', () => {
    const READONLY_FIRST = new Set(['ls', 'cat', 'head', 'tail', 'pwd', 'wc', 'grep', 'echo']);
    const GIT_READONLY = new Set(['status', 'log', 'diff', 'show']);
    for (const r of BUILTIN_ALLOW_RULES) {
        if (r.pattern === undefined) continue; // 工具级规则由 READONLY_OPS 语义保障
        const tokens = r.pattern.replace(/\s+\*$/, '').trim().split(/\s+/);
        if (tokens[0] === 'git') {
            expect(GIT_READONLY.has(tokens[1])).toBe(true);
        } else if (tokens[0] === 'npx') {
            expect(tokens.slice(0, 3).join(' ')).toMatch(/^npx (tsc --noEmit|playwright test)$/);
        } else {
            expect(READONLY_FIRST.has(tokens[0])).toBe(true);
        }
    }
});

test('isAllowed：args 子集规则——指定键深等于入参才放行，未指定键不限', () => {
    const rules = [{ tool: 'write_file', args: { path: 'agent/chat/runner.ts' } }];
    expect(isAllowed('write_file', { path: 'agent/chat/runner.ts', content: '任意新内容' }, rules)).toBe(true);
    expect(isAllowed('write_file', { path: 'agent/chat/runner.ts' }, rules)).toBe(true);
    expect(isAllowed('write_file', { path: 'agent/chat/other.ts', content: 'x' }, rules)).toBe(false);
    expect(isAllowed('write_file', { content: 'x' }, rules)).toBe(false); // 缺 path 键
    expect(isAllowed('execute_script', { path: 'agent/chat/runner.ts' }, rules)).toBe(false); // 工具名必须相同
});

test('isAllowed：args 多键需全部命中，空对象永不匹配', () => {
    const rules = [{ tool: 'x', args: { a: 1, b: 'y' } }];
    expect(isAllowed('x', { a: 1, b: 'y', c: 3 }, rules)).toBe(true);
    expect(isAllowed('x', { a: 1, b: 'n' }, rules)).toBe(false);
    expect(isAllowed('x', { a: '1', b: 'y' }, rules)).toBe(false); // 类型不符
    expect(isAllowed('x', { a: 1 }, [{ tool: 'x', args: {} }])).toBe(false); // 空 args fail-closed
});

test('isAllowed：复合命令命中自己的精确规则；前缀规则仍被复合拦截', () => {
    const exact = [{ tool: 'execute_script', pattern: 'npx tsx a.ts 2>&1 | tail -80' }];
    expect(isAllowed('execute_script', { command: 'npx tsx a.ts 2>&1 | tail -80' }, exact)).toBe(true);
    expect(isAllowed('execute_script', { command: 'npx tsx a.ts 2>&1 | tail -81' }, exact)).toBe(false); // 改参数重新问
    const prefix = [{ tool: 'execute_script', pattern: 'mkdir -p tmp *' }];
    expect(isAllowed('execute_script', { command: 'mkdir -p tmp a && rm -rf /' }, prefix)).toBe(false); // 拼接逃逸被复合拦截
});

test('loadPermissionRules：JSON 对象子集规则（任何工具可用）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-'));
    writeFileSync(
        join(dir, 'agent.permissions.json'),
        JSON.stringify({ allow: ['write_file({"path":"agent/chat/runner.ts"})'] })
    );
    const rules = loadPermissionRules(dir);
    expect(rules[0]).toEqual({ tool: 'write_file', args: { path: 'agent/chat/runner.ts' } });
    expect(isAllowed('write_file', { path: 'agent/chat/runner.ts', content: '任意' }, rules)).toBe(true);
    expect(isAllowed('write_file', { path: 'other.ts', content: '任意' }, rules)).toBe(false);
});

test('loadPermissionRules：JSON 对象规则非法时抛中文错', () => {
    const badJson = mkdtempSync(join(tmpdir(), 'perm-'));
    writeFileSync(join(badJson, 'agent.permissions.local.json'), JSON.stringify({ allow: ['write_file({坏)'] }));
    expect(() => loadPermissionRules(badJson)).toThrow(/权限配置解析失败/);

    const badShape = mkdtempSync(join(tmpdir(), 'perm-'));
    writeFileSync(join(badShape, 'agent.permissions.local.json'), JSON.stringify({ allow: ['write_file([1,2])'] }));
    expect(() => loadPermissionRules(badShape)).toThrow(/权限配置解析失败/);
});

test('deriveAllowRules：简单命令→精确+前缀两条（对齐内置集，无参数自身也命中）', () => {
    expect(deriveAllowRules('execute_script', { command: 'mkdir -p tmp' })).toEqual([
        { tool: 'execute_script', pattern: 'mkdir -p tmp' },
        { tool: 'execute_script', pattern: 'mkdir -p tmp *' },
    ]);
    const rules = deriveAllowRules('execute_script', { command: 'mkdir -p tmp' });
    expect(isAllowed('execute_script', { command: 'mkdir -p tmp' }, rules)).toBe(true); // 逐字符相同的自身
    expect(isAllowed('execute_script', { command: 'mkdir -p tmp a' }, rules)).toBe(true); // 前缀
    expect(isAllowed('execute_script', { command: 'mkdir -p tmp2' }, rules)).toBe(false); // 前缀边界：尾随空格防误命中
});

test('deriveAllowRules：复合/glob/花括号组命令→args 精确规则（避开 pattern 语义歧义）', () => {
    expect(deriveAllowRules('execute_script', { command: 'npx tsx a.ts 2>&1 | tail -80' })).toEqual([
        { tool: 'execute_script', args: { command: 'npx tsx a.ts 2>&1 | tail -80' } },
    ]);
    expect(deriveAllowRules('execute_script', { command: 'rm -rf dist/*' })).toEqual([
        { tool: 'execute_script', args: { command: 'rm -rf dist/*' } },
    ]);
    expect(deriveAllowRules('execute_script', { command: '{ foo; }' })).toEqual([
        { tool: 'execute_script', args: { command: '{ foo; }' } },
    ]);
});

test('C-1 回归：glob 命令记住后不会静默升级为裸前缀放行', () => {
    // 「rm *」曾记 pattern 规则，isAllowed 把「空格+星」当前缀 → 「rm -rf 任意」逃逸；现记 args 精确
    const rules = deriveAllowRules('execute_script', { command: 'rm *' });
    expect(rules).toEqual([{ tool: 'execute_script', args: { command: 'rm *' } }]);
    expect(isAllowed('execute_script', { command: 'rm *' }, rules)).toBe(true); // 逐字符相同的自身
    expect(isAllowed('execute_script', { command: 'rm -rf /important-dir' }, rules)).toBe(false);
    // 用户手写 pattern「rm *」仍是前缀语义（spec §3 文档化行为），derive 不再产出这种形态
    expect(isAllowed('execute_script', { command: 'rm -rf x' }, [{ tool: 'execute_script', pattern: 'rm *' }])).toBe(true);
});

test('I-1 回归：花括号组命令记住→落盘→重载不炸启动，且只命中自身', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-'));
    for (const rule of deriveAllowRules('execute_script', { command: '{ foo; }' })) {
        expect(recordPermissionRule(rule, dir)).toBe(true);
    }
    const rules = loadPermissionRules(dir); // 曾在此抛「权限配置解析失败」导致每次启动即崩
    expect(isAllowed('execute_script', { command: '{ foo; }' }, rules)).toBe(true);
    expect(isAllowed('execute_script', { command: '{ bar; }' }, rules)).toBe(false);
});

test('deriveAllowRules：write_file 记 path 子集，无 path 工具不支持记住', () => {
    expect(deriveAllowRules('write_file', { path: 'a.ts', content: 'x' })).toEqual([{ tool: 'write_file', args: { path: 'a.ts' } }]);
    expect(deriveAllowRules('deleteAllDrawerRulesExceptBuiltin', {})).toEqual([]);
    expect(deriveAllowRules('execute_script', {})).toEqual([]);
    expect(deriveAllowRules('execute_script', { command: '   ' })).toEqual([]);
});

test('serializeAllowRule 三种形态 + 经配置文件往返无损', () => {
    expect(serializeAllowRule({ tool: 'read_file' })).toBe('read_file');
    expect(serializeAllowRule({ tool: 'execute_script', pattern: 'npx tsc --noEmit *' })).toBe('execute_script(npx tsc --noEmit *)');
    expect(serializeAllowRule({ tool: 'execute_script', pattern: 'a | tail -80' })).toBe('execute_script(a | tail -80)');
    expect(serializeAllowRule({ tool: 'write_file', args: { path: 'a b.ts' } })).toBe('write_file({"path":"a b.ts"})');

    const roundTrip = [
        { tool: 'read_file' },
        { tool: 'execute_script', pattern: 'npx tsx a.ts 2>&1 | tail -80' },
        { tool: 'execute_script', pattern: 'mkdir -p tmp *' },
        { tool: 'write_file', args: { path: 'agent/chat/x.ts' } },
    ];
    for (const rule of roundTrip) {
        const dir = mkdtempSync(join(tmpdir(), 'perm-'));
        writeFileSync(join(dir, 'agent.permissions.json'), JSON.stringify({ allow: [serializeAllowRule(rule)] }));
        expect(loadPermissionRules(dir)[0]).toEqual(rule);
    }
});

test('recordPermissionRule：新建/追加去重/坏 JSON 不覆盖', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-'));
    expect(recordPermissionRule({ tool: 'write_file', args: { path: 'a.ts' } }, dir)).toBe(true);
    expect(recordPermissionRule({ tool: 'execute_script', pattern: 'mkdir -p tmp *' }, dir)).toBe(true);
    expect(recordPermissionRule({ tool: 'write_file', args: { path: 'a.ts' } }, dir)).toBe(true); // 去重
    const raw = JSON.parse(readFileSync(join(dir, 'agent.permissions.local.json'), 'utf-8'));
    expect(raw.allow).toEqual(['write_file({"path":"a.ts"})', 'execute_script(mkdir -p tmp *)']);

    const bad = mkdtempSync(join(tmpdir(), 'perm-'));
    writeFileSync(join(bad, 'agent.permissions.local.json'), '{ 坏');
    expect(recordPermissionRule({ tool: 'read_file' }, bad)).toBe(false);
    expect(readFileSync(join(bad, 'agent.permissions.local.json'), 'utf-8')).toBe('{ 坏'); // 不覆盖坏文件
});

test('I-2 回归：落盘 IO 失败（只读目录）返回 false 不抛错', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-'));
    chmodSync(dir, 0o555); // 模拟 EACCES：内存规则仍生效，持久化失败交调用方 warn
    try {
        expect(recordPermissionRule({ tool: 'read_file' }, dir)).toBe(false);
    } finally {
        chmodSync(dir, 0o755);
    }
});
