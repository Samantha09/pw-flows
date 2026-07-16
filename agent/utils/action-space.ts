/**
 * 结构化动作空间：定义 Agent 可执行的原子动作，并提供执行器与 LLM prompt。
 * 参考 browser-use 的设计，把页面元素编号后让 LLM 按 JSON 输出动作，再映射回 Playwright 执行。
 */
import type { Page } from '@playwright/test';
import type { IndexedElement } from './page-view';

export interface AgentAction {
    type: 'click' | 'fill' | 'scroll' | 'wait' | 'done';
    /** 目标元素编号（click/fill/scroll 使用） */
    index?: number;
    /** fill 时填写的文本 */
    value?: string;
    /** scroll 方向 */
    direction?: 'up' | 'down';
}

export interface AgentDecision {
    evaluation_previous_goal?: string;
    memory?: string;
    next_goal?: string;
    action: AgentAction;
}

export interface ExecuteOptions {
    /** 执行前等待内容加载的超时（毫秒） */
    waitForLoadedTimeout?: number;
}

function escapeDoubleQuotes(text: string): string {
    return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function elementDescription(el: IndexedElement): string {
    const parts = [
        `[${el.index}]`,
        el.tag,
        el.role ? `role=${el.role}` : undefined,
        el.type ? `type=${el.type}` : undefined,
        el.text ? `text="${escapeDoubleQuotes(el.text)}"` : undefined,
        el.ariaLabel ? `aria-label="${escapeDoubleQuotes(el.ariaLabel)}"` : undefined,
        el.placeholder ? `placeholder="${escapeDoubleQuotes(el.placeholder)}"` : undefined,
        el.selector ? `selector="${escapeDoubleQuotes(el.selector)}"` : undefined,
    ].filter(Boolean);
    return parts.join(' ');
}

/** 为 LLM 生成动作决策 prompt。 */
export function buildActionPrompt(
    view: { url: string; title: string; elements: IndexedElement[] },
    goal: string,
    history: string[] = []
): string {
    const elementsText = view.elements
        .map((el) => elementDescription(el))
        .join('\n') || '（当前页面没有可交互元素）';

    const historyText =
        history.length > 0
            ? `\n已执行的操作（最近优先）：\n${history.slice(-10).map((h, i) => `${i + 1}. ${h}`).join('\n')}\n`
            : '';

    return `你正在操作一个 Web 应用页面，目标如下：
${goal}

当前页面 URL：${view.url}
当前页面标题：${view.title}

页面中可见的可交互元素已经编号，列表如下（编号为 [N]，请严格按编号选择目标）：
${elementsText}
${historyText}

请根据当前页面状态和已执行操作，决定下一步动作。
必须返回严格的 JSON 对象，格式如下：
{
  "evaluation_previous_goal": "对上一步目标完成情况的简短评估（可选）",
  "memory": "需要记住的关键信息（可选）",
  "next_goal": "接下来要完成的小目标（一句话）",
  "action": {
    "type": "click" | "fill" | "scroll" | "wait" | "done",
    "index": 1,
    "value": "仅在 fill 时填写",
    "direction": "up 或 down，仅在 scroll 时填写"
  }
}

说明：
- click：点击指定编号的元素。
- fill：在指定编号的输入框/文本域中填入 value。
- scroll：滚动指定编号元素的容器，或整页（不填 index 时）。
- wait：等待页面加载或请求完成。
- done：任务完成，不再执行任何操作。

只返回 JSON，不要有任何额外说明。`;
}

/** 解析 LLM 返回的 JSON，兼容 ```json 代码块包裹。 */
export function parseDecision(text: string): AgentDecision | undefined {
    try {
        const json = text.replace(/```json\s*|```\s*/g, '').trim();
        const parsed = JSON.parse(json);
        if (!parsed.action || typeof parsed.action.type !== 'string') {
            return undefined;
        }
        return parsed as AgentDecision;
    } catch {
        return undefined;
    }
}

function findElementByIndex(elements: IndexedElement[], index?: number): IndexedElement | undefined {
    if (index === undefined) return undefined;
    return elements.find((el) => el.index === index);
}

/** 滚动指定元素或整页。 */
async function executeScroll(
    page: Page,
    elements: IndexedElement[],
    action: AgentAction
): Promise<boolean> {
    const direction = action.direction === 'up' ? -1 : 1;
    const distance = 500 * direction;
    const target = findElementByIndex(elements, action.index);
    if (target?.selector) {
        try {
            await page.evaluate(
                ({ sel, dist }: { sel: string; dist: number }) => {
                    const el = document.querySelector(sel);
                    if (el) {
                        el.scrollBy({ top: dist, behavior: 'smooth' });
                    } else {
                        window.scrollBy({ top: dist, behavior: 'smooth' });
                    }
                },
                { sel: target.selector, dist: distance }
            );
            await page.waitForTimeout(500);
            return true;
        } catch {
            // 兜底整页滚动
        }
    }
    await page.evaluate((dist) => window.scrollBy({ top: dist, behavior: 'smooth' }), distance);
    await page.waitForTimeout(500);
    return true;
}

/** 把元素滚动到视口中央。 */
async function scrollIntoView(page: Page, selector: string): Promise<void> {
    await page
        .evaluate((sel) => {
            const el = document.querySelector(sel);
            if (el) {
                (el as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }, selector)
        .catch(() => undefined);
    await page.waitForTimeout(300);
}

/** 使用坐标点击作为兜底方案。 */
async function clickByCoordinate(page: Page, bbox: { x: number; y: number; width: number; height: number }): Promise<void> {
    const x = Math.round(bbox.x + bbox.width / 2);
    const y = Math.round(bbox.y + bbox.height / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(300);
}

/** 执行单个 Agent 动作，支持多层 fallback。 */
export async function executeAction(
    page: Page,
    action: AgentAction,
    elements: IndexedElement[],
    options?: ExecuteOptions
): Promise<boolean> {
    switch (action.type) {
        case 'done':
            return false;

        case 'wait':
            await page.waitForTimeout(1000);
            return true;

        case 'scroll':
            return executeScroll(page, elements, action);

        case 'click': {
            const target = findElementByIndex(elements, action.index);
            if (!target) {
                return false;
            }
            const selector = target.selector;
            const text = target.text;

            // 1. 首选 selector 点击
            if (selector) {
                try {
                    const locator = page.locator(selector).first();
                    if (await locator.isVisible().catch(() => false)) {
                        await locator.click();
                        return true;
                    }
                } catch {
                    // fallback
                }
            }

            // 2. 按文本点击
            if (text) {
                try {
                    const locator = page.getByText(text).first();
                    if (await locator.isVisible().catch(() => false)) {
                        await locator.click();
                        return true;
                    }
                } catch {
                    // fallback
                }
            }

            // 3. 坐标点击兜底
            if (target.bbox) {
                await scrollIntoView(page, selector ?? 'body');
                await clickByCoordinate(page, target.bbox);
                return true;
            }

            return false;
        }

        case 'fill': {
            const target = findElementByIndex(elements, action.index);
            if (!target || !action.value) {
                return false;
            }
            const selector = target.selector;
            const text = target.text;

            // 聚焦
            if (selector) {
                try {
                    const locator = page.locator(selector).first();
                    if (await locator.isVisible().catch(() => false)) {
                        await locator.fill(action.value);
                        return true;
                    }
                } catch {
                    // fallback
                }
            }
            if (text) {
                try {
                    const locator = page.getByText(text).first();
                    if (await locator.isVisible().catch(() => false)) {
                        await locator.fill(action.value);
                        return true;
                    }
                } catch {
                    // fallback
                }
            }
            if (target.bbox) {
                await scrollIntoView(page, selector ?? 'body');
                await clickByCoordinate(page, target.bbox);
                await page.keyboard.type(action.value);
                return true;
            }
            return false;
        }

        default:
            return false;
    }
}
