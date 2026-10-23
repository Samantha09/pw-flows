/**
 * UiEvent 统一事件流：单回合内所有可观测活动的建模（spec 2026-10-21 §4.1）。
 * TUI 状态栏/任务列表、TurnHandlers 适配层、/doctor 诊断消费同一来源。
 * 本模块零依赖（不持 logger/ink），监听器异常在 emit 内隔离。
 */

/** 子 Agent 名单：supervisor 为顶层主管，其余为 handoff 目标。 */
export type AgentName = 'supervisor' | 'explore' | 'plan' | 'run' | 'diagnose';

export type UiEvent =
    | { kind: 'turn_started'; input: string }
    | { kind: 'token'; text: string }
    | { kind: 'tool_call'; agent: AgentName; name: string; argsSummary: string }
    | { kind: 'agent_active'; agent: AgentName }
    | { kind: 'task_started'; taskId: string; label: string }
    | { kind: 'task_progress'; taskId: string; label: string }
    /** task_finished 可选带最终 label（含 ✓/✗ 与进度）；缺省时消费方在旧 label 后补标记 */
    | { kind: 'task_finished'; taskId: string; ok: boolean; label?: string }
    | { kind: 'turn_finished'; failed: boolean }
    | { kind: 'error'; message: string; where?: string };

/** 事件总线：订阅/分发 + 最近事件环形缓冲（供 /doctor 诊断摘要）。 */
export interface EventBus {
    /** 分发事件；单个监听器抛错被隔离（写 stderr），不影响其他监听器与后续 emit。 */
    emit(e: UiEvent): void;
    /** 订阅全部事件；返回退订函数。 */
    subscribe(fn: (e: UiEvent) => void): () => void;
    /** 最近事件缓冲副本（最旧在前，长度 ≤ maxBuffer）。 */
    snapshot(): UiEvent[];
}

const DEFAULT_MAX_BUFFER = 200;

export function createEventBus(maxBuffer: number = DEFAULT_MAX_BUFFER): EventBus {
    const listeners = new Set<(e: UiEvent) => void>();
    let buffer: UiEvent[] = [];
    return {
        emit(e: UiEvent): void {
            buffer = [...buffer.slice(-(maxBuffer - 1)), e];
            for (const fn of [...listeners]) {
                try {
                    fn(e);
                } catch (err) {
                    // 隔离监听器异常：事件流是观测通道，绝不能让 TUI 回调炸进业务路径
                    console.error(`[events] 监听器异常（已隔离）：${err instanceof Error ? err.message : String(err)}`);
                }
            }
        },
        subscribe(fn: (e: UiEvent) => void): () => void {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        snapshot(): UiEvent[] {
            return [...buffer];
        },
    };
}

/** 事件单行中文摘要（kind + 关键字段），供 /doctor 的「最近事件」段。 */
function summarize(e: UiEvent): string {
    switch (e.kind) {
        case 'turn_started':
            return `turn_started 输入「${e.input.slice(0, 40)}」`;
        case 'token':
            return `token ${e.text.slice(0, 40)}`;
        case 'tool_call':
            return `tool_call ${e.agent} · ${e.name} ${e.argsSummary.slice(0, 60)}`;
        case 'agent_active':
            return `agent_active → ${e.agent}`;
        case 'task_started':
            return `task_started ${e.label}`;
        case 'task_progress':
            return `task_progress ${e.label}`;
        case 'task_finished':
            return `task_finished ${e.taskId} ${e.ok ? '✓' : '✗'}`;
        case 'turn_finished':
            return `turn_finished${e.failed ? '（失败）' : ''}`;
        case 'error':
            return `error${e.where ? `（${e.where}）` : ''} ${e.message.slice(0, 60)}`;
    }
}

/** 最近事件格式化为多行中文摘要，最多 max 条（最旧在前 → 最新在尾）。 */
export function formatRecentEvents(events: UiEvent[], max: number = 20): string {
    return events.slice(-max).map(summarize).join('\n');
}
