/**
 * 结构化动作空间：定义 Agent 可执行的原子动作，并提供执行器与 LLM prompt。
 * 参考 browser-use 的设计，把页面元素编号后让 LLM 按 JSON 输出动作，再映射回 Playwright 执行。
 */
import type { Page } from '@playwright/test';
import type { IndexedElement } from './page-view';
import { buildActionPrompt } from '../prompt/action/action.prompt';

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
