// 权限 allowlist（对标 Claude Code permissions.allow）：配置文件 + 内置只读集声明免确认规则，
// 确认门命中即放行。fail-closed：加载失败抛中文错，匹配任何不确定一律不放行。
//
// 安全底线：参数级前缀规则对复合命令不生效（含 ; && || | 重定向 反引号 $( 换行 一律交确认门），
// 防 `git status && rm -rf` 这类逃逸。
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

/** 免确认规则（已解析形态）。 */
export interface AllowRule {
    /** 工具名（精确）。 */
    tool: string;
    /**
     * 参数模式：仅 execute_script 支持，匹配其 command 字段。
     * 尾「 *」= 前缀匹配；无「*」= 精确匹配。undefined = 工具级放行（任意参数）。
     */
    pattern?: string;
    /**
     * 参数子集规则（记住允许持久化用）：规则中每个键必须深等于工具入参对应键，未指定的键不限。
     * 与 pattern 互斥；两者都缺省 = 工具级放行。
     */
    args?: Record<string, unknown>;
}

/** 用户规则配置文件名（可提交，团队共享）。 */
export const SHARED_PERMISSIONS_FILE = 'agent.permissions.json';
/** 用户规则配置文件名（个人，应 gitignore）。 */
export const LOCAL_PERMISSIONS_FILE = 'agent.permissions.local.json';

/**
 * 内置默认放行集（只增不减、只含只读语义，新增须过 review）：
 * 只读工具整体放行 + 常用只读 shell 前缀（复合命令不享受前缀放行，见 isCompoundCommand）。
 */
export const BUILTIN_ALLOW_RULES: AllowRule[] = [
    // 只读工具整体放行
    { tool: 'read_file' },
    { tool: 'read_agent_log' },
    { tool: 'get_session_state' },
    { tool: 'analyze_screenshot' },
    { tool: 'appCardExists' },
    { tool: 'discoverAppInterfaces' },
    // 常用只读 shell 前缀
    // 安全约束（终审 C-1/I-1/I-2）：只收「单命令形态也只读」的前缀——
    // find（-delete/-exec 无元字符也能删/执行）、git branch（-D/-m 写）、npx tsc 宽前缀（--outFile 覆写）
    // 均不得入内置集；用户确有需要可在配置文件里自行添加。
    { tool: 'execute_script', pattern: 'ls' },
    { tool: 'execute_script', pattern: 'ls *' },
    { tool: 'execute_script', pattern: 'cat *' },
    { tool: 'execute_script', pattern: 'head *' },
    { tool: 'execute_script', pattern: 'tail *' },
    { tool: 'execute_script', pattern: 'pwd' },
    { tool: 'execute_script', pattern: 'wc *' },
    { tool: 'execute_script', pattern: 'grep *' },
    { tool: 'execute_script', pattern: 'echo *' },
    { tool: 'execute_script', pattern: 'git status *' },
    { tool: 'execute_script', pattern: 'git log *' },
    { tool: 'execute_script', pattern: 'git diff *' },
    { tool: 'execute_script', pattern: 'git show *' },
    { tool: 'execute_script', pattern: 'npx tsc --noEmit' },
    { tool: 'execute_script', pattern: 'npx tsc --noEmit *' },
    { tool: 'execute_script', pattern: 'npx playwright test *' },
];

/** 复合命令判定：含 ; && || | 换行 反引号 $( > < 任一即 true（不享受参数级前缀放行）。 */
export function isCompoundCommand(command: string): boolean {
    // ; & | 换行(\n \r) 反引号 $ ( ) > < 任一即复合；\r 单独列出作纵深防御（sh 不认但宁可多问）
    return /[;&|`$()<>]/.test(command) || /[\r\n]/.test(command);
}

/** 深比较（args 子集规则用）：Object.is + 递归数组/对象。 */
function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
    }
    const ea = Object.entries(a as Record<string, unknown>);
    const eb = Object.entries(b as Record<string, unknown>);
    return ea.length === eb.length && ea.every(([k, v]) => deepEqual(v, (b as Record<string, unknown>)[k]));
}

/**
 * 单条规则文本解析：工具名 / execute_script(模式) / 任意工具({JSON} 子集)。
 * 按首个「(」切分（支持 pattern 内含括号）；非法条目抛中文错（带原文，fail-loud）。
 */
function parseRuleEntry(entry: string, filePath: string): AllowRule {
    const text = entry.trim();
    const openIdx = text.indexOf('(');
    if (openIdx === -1) {
        if (!/^[A-Za-z0-9_]+$/.test(text)) {
            throw new Error(`权限配置解析失败（${filePath}）：规则条目「${entry}」无法解析`);
        }
        return { tool: text };
    }
    const toolName = text.slice(0, openIdx);
    if (!/^[A-Za-z0-9_]+$/.test(toolName) || !text.endsWith(')')) {
        throw new Error(`权限配置解析失败（${filePath}）：规则条目「${entry}」无法解析`);
    }
    const content = text.slice(openIdx + 1, -1);
    if (content.startsWith('{')) {
        let args: unknown;
        try {
            args = JSON.parse(content);
        } catch (e) {
            throw new Error(
                `权限配置解析失败（${filePath}）：条目「${entry}」的 JSON 参数非法：${e instanceof Error ? e.message : String(e)}`
            );
        }
        if (typeof args !== 'object' || args === null || Array.isArray(args)) {
            throw new Error(`权限配置解析失败（${filePath}）：条目「${entry}」的 JSON 参数必须是对象`);
        }
        return { tool: toolName, args: args as Record<string, unknown> };
    }
    if (toolName !== 'execute_script') {
        throw new Error(
            `权限配置解析失败（${filePath}）：参数级规则仅支持 execute_script(模式) 或 工具名({JSON})，条目「${entry}」用在「${toolName}」上`
        );
    }
    return { tool: toolName, pattern: content };
}

/** 读取单个配置文件：缺文件=空贡献；坏 JSON/非法结构抛中文错（fail-loud，不静默放开）。 */
function loadFileRules(filePath: string): AllowRule[] {
    if (!existsSync(filePath)) return [];
    let raw: unknown;
    try {
        raw = JSON.parse(readFileSync(filePath, 'utf-8'));
    } catch (e) {
        throw new Error(`权限配置解析失败（${filePath}）：${e instanceof Error ? e.message : String(e)}`);
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new Error(`权限配置解析失败（${filePath}）：顶层必须是对象（{ "allow": [...] }）`);
    }
    const allow = (raw as { allow?: unknown }).allow;
    if (allow === undefined) return [];
    if (!Array.isArray(allow) || allow.some((r) => typeof r !== 'string')) {
        throw new Error(`权限配置解析失败（${filePath}）：allow 必须是字符串数组`);
    }
    return (allow as string[]).map((entry) => parseRuleEntry(entry, filePath));
}

/**
 * 从双文件加载用户规则：cwd/agent.permissions.json + cwd/agent.permissions.local.json；
 * 缺文件=空。返回「用户规则在前、内置规则殿后」的合并数组（命中即放行，顺序无影响语义）。
 */
export function loadPermissionRules(cwd: string = process.cwd()): AllowRule[] {
    const userRules = [
        ...loadFileRules(join(cwd, SHARED_PERMISSIONS_FILE)),
        ...loadFileRules(join(cwd, LOCAL_PERMISSIONS_FILE)),
    ];
    return [...userRules, ...BUILTIN_ALLOW_RULES];
}

/**
 * 命中任一规则即 true；解析失败/模式异常按 false（fail-closed）。
 * 匹配顺序：args 子集 → 工具级 → 精确 pattern（不受复合拦截，复合命令记住的规则在此放行）
 * → 复合拦截 → 前缀 pattern。参数级 pattern 仅对 execute_script 的 command 字符串生效。
 */
export function isAllowed(tool: string, args: Record<string, unknown>, rules: AllowRule[]): boolean {
    for (const rule of rules) {
        if (rule.tool !== tool) continue;
        // args 子集规则：指定键深等于入参才放行；空对象永不匹配（fail-closed），且不降级为工具级
        if (rule.args !== undefined) {
            const entries = Object.entries(rule.args);
            if (entries.length > 0 && entries.every(([k, v]) => deepEqual(v, args[k]))) return true;
            continue;
        }
        if (rule.pattern === undefined) return true; // 工具级放行
        // 参数级 pattern：仅 execute_script（加载期已拦截，此处再守一道 fail-closed）
        if (tool !== 'execute_script') continue;
        const command = args.command;
        if (typeof command !== 'string') continue;
        const pattern = rule.pattern.trim();
        // 精确优先：「记住允许」持久化的复合命令规则在此放行（只命中逐字符相同的命令）
        if (command === pattern) return true;
        if (isCompoundCommand(command)) continue; // 复合命令不享受前缀放行，交确认门
        if (pattern.endsWith(' *')) {
            // 前缀匹配（spec §3：尾「空格+星」触发）；只摘星号、保留尾空格——
            // 前缀即「模式去掉 * 的部分」，故「npx tsc」无参不命中「npx tsc *」
            const prefix = pattern.slice(0, -1);
            if (prefix.trim() === '') continue; // 裸 "*" = 全放行，拒绝（fail-closed）
            if (command.startsWith(prefix)) return true;
        }
    }
    return false;
}

/**
 * 从一次已批准的工具调用派生「记住允许」规则（0~2 条）；无法安全派生时返回空数组（UI 不显示 a 选项）。
 * - execute_script 简单命令 → 精确 + 前缀两条（对齐内置集：精确补无参数自身命中，前缀覆盖带参数变体）；
 *   复合命令 / 以 * 结尾（glob）/ 花括号组开头 → args 精确规则 {command}——
 *   避开 pattern 序列化的两处歧义：「空格+星」结尾会被当前缀放行（C-1），「{ 开头」会被当 JSON 解析（I-1）。
 *   args 子集匹配只认逐字符相同的命令，拼接/改参数仍走确认门。
 * - 其他工具 args 含字符串 path → {path} 子集规则（对该路径的任意内容写入放行）；
 *   无 path → 空（整工具放行过宽）。
 */
export function deriveAllowRules(tool: string, args: Record<string, unknown>): AllowRule[] {
    if (tool === 'execute_script') {
        const command = args.command;
        if (typeof command !== 'string' || command.trim() === '') return [];
        if (isCompoundCommand(command) || command.endsWith('*') || command.trimStart().startsWith('{')) {
            return [{ tool, args: { command } }];
        }
        return [
            { tool, pattern: command },
            { tool, pattern: `${command} *` },
        ];
    }
    if (typeof args.path === 'string' && args.path.trim() !== '') {
        return [{ tool, args: { path: args.path } }];
    }
    return [];
}

/** 规则文本化（持久化/去重用）：工具级=工具名；pattern=tool(模式)；args=tool({JSON})。 */
export function serializeAllowRule(rule: AllowRule): string {
    if (rule.args !== undefined) return `${rule.tool}(${JSON.stringify(rule.args)})`;
    if (rule.pattern !== undefined) return `${rule.tool}(${rule.pattern})`;
    return rule.tool;
}

/**
 * 把规则追加进 cwd/agent.permissions.local.json（记住允许的持久化）。
 * 坏 JSON/结构异常时不覆盖用户文件，返回 false（调用方 warn，内存规则仍本会话生效）。
 * 成功或已存在（去重）返回 true。
 */
export function recordPermissionRule(rule: AllowRule, cwd: string = process.cwd()): boolean {
    const filePath = join(cwd, LOCAL_PERMISSIONS_FILE);
    let existing: string[] = [];
    if (existsSync(filePath)) {
        let raw: unknown;
        try {
            raw = JSON.parse(readFileSync(filePath, 'utf-8'));
        } catch {
            return false; // 坏 JSON：不覆盖，fail-loud 交由下次启动暴露
        }
        if (typeof raw === 'object' && raw !== null && Array.isArray((raw as { allow?: unknown }).allow)) {
            existing = ((raw as { allow: unknown[] }).allow as unknown[]).filter((r): r is string => typeof r === 'string');
        }
        // 结构异常（allow 非数组）：视为空从头写——本文件由 permissions 模块独占，覆盖可接受
    }
    const text = serializeAllowRule(rule);
    if (!existing.includes(text)) existing.push(text);
    try {
        writeFileSync(filePath, `${JSON.stringify({ allow: existing }, null, 4)}\n`, 'utf-8');
    } catch {
        return false; // 写盘 IO 失败（EACCES/ENOSPC 等）：内存规则仍生效，持久化交调用方 warn（I-2）
    }
    return true;
}
