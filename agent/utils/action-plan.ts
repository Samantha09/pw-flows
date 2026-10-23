/**
 * 动作计划：一次把当前页面所有可交互元素发给 LLM，让它直接生成一个操作计划（多步动作）。
 * 这样可以大幅减少 LLM 调用次数，避免一步一问的慢速交互。
 */
import type { Page } from '@playwright/test';
import type { IndexedElement } from './page-view';
import type { AgentAction } from './action-space';
import { executeAction } from './action-space';
import { buildPlanPrompt } from '../prompt/action/plan.prompt';

export interface AgentPlan {
    evaluation_previous_goal?: string;
    memory?: string;
    next_goal?: string;
    actions: AgentAction[];
}

/** 解析 LLM 返回的计划 JSON。 */
export function parsePlan(text: string): AgentPlan | undefined {
    try {
        const json = text.replace(/```json\s*|```\s*/g, '').trim();
        const parsed = JSON.parse(json);
        if (!Array.isArray(parsed.actions)) {
            return undefined;
        }
        return parsed as AgentPlan;
    } catch {
        return undefined;
    }
}

export interface PlanResult {
    executed: number;
    failed: boolean;
    lastAction?: AgentAction;
}

/** 顺序执行一个动作计划，遇到失败或执行完所有动作后返回。 */
export async function executePlan(
    page: Page,
    actions: AgentAction[],
    elements: IndexedElement[]
): Promise<PlanResult> {
    for (let i = 0; i < actions.length; i++) {
        const action = actions[i];
        if (action.type === 'done') {
            return { executed: i, failed: false, lastAction: action };
        }
        const ok = await executeAction(page, action, elements);
        if (!ok) {
            return { executed: i, failed: true, lastAction: action };
        }
        await page.waitForTimeout(400);
    }
    return { executed: actions.length, failed: false };
}
