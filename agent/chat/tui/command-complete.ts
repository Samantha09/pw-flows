/**
 * / 命令 Tab 补全纯逻辑（spec 2026-10-21 §4.3）。
 * 只补内建命令，不补工具名/文件路径。
 */

/** 全部内建 slash 命令（不含斜杠）。 */
export const COMMANDS: string[] = [
    'clear',
    'doctor',
    'exit',
    'help',
    'interrupt',
    'login',
    'quit',
    'reset',
    'status',
    'stop',
    'target',
    'tools',
];

/**
 * 前缀匹配候选：draft 以 '/' 开头且不含空格时，返回字典序的命令名列表（不含斜杠）；
 * 其余输入返回空数组（无补全动作）。
 */
export function commandCandidates(draft: string, commands: string[] = COMMANDS): string[] {
    if (!draft.startsWith('/') || draft.includes(' ')) return [];
    const prefix = draft.slice(1).toLowerCase();
    return commands.filter((c) => c.startsWith(prefix)).sort();
}
