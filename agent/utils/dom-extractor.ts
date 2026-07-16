/**
 * DOM 提取器：在浏览器页面中收集可交互元素信息，供 PageMiner 生成 page entity。
 * 只提取可见、可交互元素，并做去重和上限控制。
 */
import type { Page } from '@playwright/test';

export interface DomElementInfo {
    tag: string;
    role?: string;
    ariaLabel?: string;
    placeholder?: string;
    text?: string;
    class?: string;
    dataTestid?: string;
    id?: string;
    name?: string;
    type?: string;
    href?: string;
    visible: boolean;
    interactable: boolean;
}

export interface DomInfo {
    url: string;
    title: string;
    elements: DomElementInfo[];
}

export async function extractDomInfo(page: Page): Promise<DomInfo> {
    return page.evaluate(() => {
        const isVisible = (el: Element) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        };
        const isInteractable = (el: Element) => {
            const tag = el.tagName.toLowerCase();
            const role = el.getAttribute('role');
            return (
                ['a', 'button', 'input', 'select', 'textarea'].includes(tag) ||
                role === 'button' ||
                role === 'link' ||
                role === 'tab' ||
                role === 'menuitem' ||
                el.hasAttribute('onclick') ||
                (el as HTMLElement).tabIndex >= 0
            );
        };
        const selector = [
            'a',
            'button',
            'input',
            'select',
            'textarea',
            '[role="button"]',
            '[role="link"]',
            '[role="tab"]',
            '[role="menuitem"]',
            '.ant-btn',
            '.ant-input',
            '.ant-tabs-tab',
        ].join(', ');
        const seen = new Set<string>();
        const elements: DomElementInfo[] = [];
        for (const el of document.querySelectorAll(selector)) {
            const info: DomElementInfo = {
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute('role') ?? undefined,
                ariaLabel: el.getAttribute('aria-label') ?? undefined,
                placeholder: el.getAttribute('placeholder') ?? undefined,
                text: (el.textContent ?? '').trim().slice(0, 200) || undefined,
                class: el.className || undefined,
                dataTestid: el.getAttribute('data-testid') ?? undefined,
                id: el.id || undefined,
                name: el.getAttribute('name') ?? undefined,
                type: el.getAttribute('type') ?? undefined,
                href: (el as HTMLAnchorElement).href || undefined,
                visible: isVisible(el),
                interactable: isInteractable(el),
            };
            const key = `${info.tag}|${info.text}|${info.class}|${info.id}|${info.dataTestid}`;
            if (seen.has(key)) continue;
            seen.add(key);
            elements.push(info);
            if (elements.length >= 200) break;
        }
        return {
            url: location.href,
            title: document.title,
            elements,
        };
    });
}
