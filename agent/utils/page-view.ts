/**
 * 页面交互视图：把页面中可见可交互元素编号，并在页面上绘制高亮框与编号。
 * 借鉴 browser-use 的“元素编号 + 视觉标注”思路，让 LLM 通过编号下达动作指令。
 */
import type { Page } from '@playwright/test';
import { extractDomInfo } from './dom-extractor';
import type { DomElementInfo } from './dom-extractor';

export interface IndexedElement extends DomElementInfo {
    index: number;
}

export interface InteractivePageView {
    url: string;
    title: string;
    elements: IndexedElement[];
    screenshotPath?: string;
}

export interface BuildPageViewOptions {
    /** 最多给多少个元素编号（默认 50） */
    maxElements?: number;
    /** 如果提供路径，会在绘制高亮后截图保存 */
    screenshotPath?: string;
    /** 是否绘制高亮框（默认 true） */
    draw?: boolean;
}

/** 构建带编号的页面交互视图。
 * 结果只包含可见、可交互、非全局导航的元素。
 */
export async function buildInteractivePageView(
    page: Page,
    options: BuildPageViewOptions = {}
): Promise<InteractivePageView> {
    const maxElements = options.maxElements ?? 50;
    const draw = options.draw !== false;

    const dom = await extractDomInfo(page, { includeBbox: true });
    const candidates = dom.elements
        .filter((el) => el.visible && el.interactable && !el.isGlobalNav)
        .slice(0, maxElements)
        .map((el, idx) => ({ ...el, index: idx + 1 }));

    if (draw) {
        await drawHighlights(page, candidates);
    }

    let screenshotPath: string | undefined;
    if (options.screenshotPath) {
        await page.screenshot({ path: options.screenshotPath });
        screenshotPath = options.screenshotPath;
    }

    if (draw) {
        await removeHighlights(page);
    }

    return {
        url: dom.url,
        title: dom.title,
        elements: candidates,
        screenshotPath,
    };
}

/** 在页面上绘制高亮框和编号。 */
export async function drawHighlights(page: Page, elements: IndexedElement[]): Promise<void> {
    await page.evaluate((items) => {
        // 清理旧的高亮层
        const old = document.getElementById('agent-highlight-layer');
        if (old) old.remove();

        const layer = document.createElement('div');
        layer.id = 'agent-highlight-layer';
        layer.style.position = 'fixed';
        layer.style.top = '0';
        layer.style.left = '0';
        layer.style.width = '100%';
        layer.style.height = '100%';
        layer.style.pointerEvents = 'none';
        layer.style.zIndex = '2147483647';
        document.body.appendChild(layer);

        for (const item of items) {
            if (!item.bbox) continue;
            const { x, y, width, height } = item.bbox;
            if (width <= 0 || height <= 0) continue;

            const box = document.createElement('div');
            box.style.position = 'absolute';
            box.style.left = `${x}px`;
            box.style.top = `${y}px`;
            box.style.width = `${width}px`;
            box.style.height = `${height}px`;
            box.style.border = '2px solid #ff4d4f';
            box.style.backgroundColor = 'rgba(255, 77, 79, 0.08)';
            box.style.boxSizing = 'border-box';

            const badge = document.createElement('div');
            badge.textContent = String(item.index);
            badge.style.position = 'absolute';
            badge.style.top = '-14px';
            badge.style.left = '-2px';
            badge.style.backgroundColor = '#ff4d4f';
            badge.style.color = '#fff';
            badge.style.fontSize = '12px';
            badge.style.lineHeight = '14px';
            badge.style.padding = '0 4px';
            badge.style.borderRadius = '2px';
            badge.style.fontFamily = 'sans-serif';
            badge.style.whiteSpace = 'nowrap';

            box.appendChild(badge);
            layer.appendChild(box);
        }
    }, elements);
}

/** 移除页面上的高亮层。 */
export async function removeHighlights(page: Page): Promise<void> {
    await page.evaluate(() => {
        const layer = document.getElementById('agent-highlight-layer');
        if (layer) layer.remove();
    });
}
