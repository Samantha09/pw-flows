/**
 * DOM 提取器：在浏览器页面中收集可交互元素信息，供 PageMiner 生成 page entity。
 * 只提取可见、可交互元素，标记全局导航/菜单元素，并做去重和上限控制。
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
    /** 是否属于全局导航/侧边栏菜单（每个页面都一样，应忽略） */
    isGlobalNav: boolean;
    /** 基于 data-testid/id/class/role/text 自动计算出的推荐选择器 */
    selector?: string;
    /** 元素在视口中的位置与尺寸（可选） */
    bbox?: { x: number; y: number; width: number; height: number };
}

export interface DomInfo {
    url: string;
    title: string;
    elements: DomElementInfo[];
    /** 各 Tab 面板采集到的元素（由 tab-explorer 等补充） */
    tabs?: { title: string; elements: DomElementInfo[] }[];
}

export interface ExtractDomOptions {
    /** 是否在结果中返回每个可见元素的视口 bounding box */
    includeBbox?: boolean;
}

export async function extractDomInfo(page: Page, options?: ExtractDomOptions): Promise<DomInfo> {
    return page.evaluate((opts) => {
        const GLOBAL_NAV_SELECTORS = [
            'nav',
            'aside',
            '[role="navigation"]',
            '[role="menu"]',
            '.ant-menu',
            '.ant-layout-sider',
            '.ant-pro-sider',
            '.sidebar',
            '.global-nav',
        ];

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
        const isInsideGlobalNav = (el: Element) => {
            let node: Element | null = el.parentElement;
            while (node) {
                if (node.matches?.(GLOBAL_NAV_SELECTORS.join(', '))) {
                    return true;
                }
                node = node.parentElement;
            }
            return false;
        };
        const buildSelector = (el: Element): string => {
            const tag = el.tagName.toLowerCase();
            const dataTestid = el.getAttribute('data-testid');
            if (dataTestid) return `[data-testid="${dataTestid}"]`;
            if (el.id) return `#${el.id}`;
            const cls = Array.from(el.classList)
                .filter((c) => c && !c.startsWith('ant-') && !c.startsWith('pro-'))
                .slice(0, 2)
                .join('.');
            const role = el.getAttribute('role');
            const ariaLabel = el.getAttribute('aria-label');
            const placeholder = el.getAttribute('placeholder');
            const text = (el.textContent ?? '').trim().slice(0, 40);
            if (cls) return `${tag}.${cls}`;
            if (role && ariaLabel) return `${tag}[role="${role}"][aria-label="${ariaLabel}"]`;
            if (ariaLabel) return `${tag}[aria-label="${ariaLabel}"]`;
            if (placeholder) return `${tag}[placeholder="${placeholder}"]`;
            if (text) return `${tag}:has-text("${text}")`;
            return tag;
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
            const rect = el.getBoundingClientRect();
            const visible = rect.width > 0 && rect.height > 0;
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
                visible,
                interactable: isInteractable(el),
                isGlobalNav: isInsideGlobalNav(el),
                selector: buildSelector(el),
            };
            if (opts?.includeBbox && visible) {
                info.bbox = {
                    x: Math.round(rect.x),
                    y: Math.round(rect.y),
                    width: Math.round(rect.width),
                    height: Math.round(rect.height),
                };
            }
            const key = `${info.tag}|${info.text}|${info.class}|${info.id}|${info.dataTestid}|${info.isGlobalNav}`;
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
    }, options);
}
