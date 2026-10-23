/**
 * 事件流 → TUI 视图状态归约（spec 2026-10-21 §4.2）。
 * 纯函数：无变化返回原引用（配合 React memo）。任务列表保留完成行（终审 I2）：
 * task_progress 与 task_finished 背靠背发出、ink throttle 会把中间态合并掉——
 * 完成瞬间的行就是用户唯一能看到的进度，必须带 ✓/✗ 终态落盘，由 turn_started 清旧行。
 */
import type { UiEvent, AgentName } from './events';

export type { AgentName } from './events';

/** 活动任务项（任务列表一行）。 */
export interface TaskItem {
    taskId: string;
    label: string;
}

/** 状态栏/任务列表的视图模型。 */
export interface AgentViewState {
    /** 当前活跃 Agent（默认 supervisor；turn_finished 归位） */
    activeAgent: AgentName;
    /** 活动任务（started 未 finished），按开始顺序 */
    tasks: TaskItem[];
}

export function createInitialViewState(): AgentViewState {
    return { activeAgent: 'supervisor', tasks: [] };
}

export function reduceUiEvent(state: AgentViewState, e: UiEvent): AgentViewState {
    switch (e.kind) {
        case 'agent_active':
            return e.agent === state.activeAgent ? state : { ...state, activeAgent: e.agent };
        case 'task_started': {
            const idx = state.tasks.findIndex((t) => t.taskId === e.taskId);
            if (idx >= 0) {
                const tasks = state.tasks.slice();
                tasks[idx] = { taskId: e.taskId, label: e.label };
                return { ...state, tasks };
            }
            return { ...state, tasks: [...state.tasks, { taskId: e.taskId, label: e.label }] };
        }
        case 'task_progress': {
            const idx = state.tasks.findIndex((t) => t.taskId === e.taskId);
            if (idx < 0) return state;
            const tasks = state.tasks.slice();
            tasks[idx] = { taskId: e.taskId, label: e.label };
            return { ...state, tasks };
        }
        case 'task_finished': {
            const idx = state.tasks.findIndex((t) => t.taskId === e.taskId);
            if (idx < 0) return state; // 未知 id 不新增行
            const tasks = state.tasks.slice();
            const old = state.tasks[idx];
            tasks[idx] = { taskId: e.taskId, label: e.label ?? `${old.label} ${e.ok ? '✓' : '✗'}` };
            return { ...state, tasks };
        }
        case 'turn_started':
            // 新一轮开始：清空上一轮残留完成行（activeAgent 不动，由后续 agent_active 纠正）
            return state.tasks.length ? { ...state, tasks: [] } : state;
        case 'turn_finished':
            // 回合收束（含打断/异常）清空活动任务、归位 supervisor，防队列连发残留僵尸任务
            if (state.tasks.length === 0 && state.activeAgent === 'supervisor' && !e.failed) return state;
            return { activeAgent: 'supervisor', tasks: [] };
        default:
            return state;
    }
}
