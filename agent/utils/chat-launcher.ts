/**
 * chat 子命令的 spawn 决策（Task 4, A1e）。
 *
 * cli.ts 的 chat 子命令据此决定拉起哪个入口（纯函数，便于单测）：
 * - 有 goal → 无人值守批量入口 agent/chat/batch.ts（Task 2），goal 经 env 契约传递；
 * - 无 goal → 交互入口 agent/chat/main.ts（REPL/TUI）；
 * - headless 选项叠加任意入口（批量模式默认无头，显式指定可切 headed）。
 */

/** spawn 计划：脚本路径 + 追加进子进程环境的变量。 */
export interface ChatSpawnPlan {
    script: string;
    extraEnv: Record<string, string>;
}

export interface ChatSpawnOptions {
    /** 批量模式测试目标；trim 后为空视为未提供 */
    goal?: string;
    /** 无头模式 */
    headless?: boolean;
}

/** 交互入口与批量入口的脚本路径（相对仓库根，tsx 直接执行）。 */
const INTERACTIVE_SCRIPT = 'agent/chat/main.ts';
const BATCH_SCRIPT = 'agent/chat/batch.ts';

/** 决定 chat 子命令 spawn 哪个脚本、附带哪些环境变量。 */
export function resolveChatSpawn(options: ChatSpawnOptions): ChatSpawnPlan {
    const goal = options.goal?.trim();
    const extraEnv: Record<string, string> = {};
    if (goal) extraEnv.AGENT_CHAT_GOAL = goal;
    if (options.headless) extraEnv.AGENT_CHAT_HEADLESS = '1';
    return {
        script: goal ? BATCH_SCRIPT : INTERACTIVE_SCRIPT,
        extraEnv,
    };
}
