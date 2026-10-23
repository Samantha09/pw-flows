/**
 * DOM 提取器：在浏览器页面中收集可交互元素信息，供 PageMiner 生成 page entity。
 * 只提取可见、可交互元素，标记全局导航/菜单元素，并做去重和上限控制。
 */
import type { Page } from '@playwright/test';
import { loadAgentConfig, getConfigValue, type AgentConfig } from '../config/agent-config';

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
    /** 元素所在最近内容/上下文容器的 class（如 table-box、ant-input-search、page-risk-strategy） */
    contextClass?: string;
    /** 最近 Tab 栏容器（.ant-tabs-bar / .ant-tabs-nav）父级的 class，用于区分不同 Tab 组 */
    tabBarContextClass?: string;
    /** 是否在抽屉（.ant-drawer）内 */
    isInDrawer?: boolean;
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
    /** 只采集该 CSS 选择器对应容器内的元素（用于抽屉/弹窗等局部区域） */
    rootSelector?: string;
}

interface ExtractPayload extends ExtractDomOptions {
    globalNavSelectors: string[];
    contentRootSelectors: string[];
    contextSelectors: string[];
    tabBarSelectors: string[];
    drawerSelectors: string[];
    maskSelectors: string[];
    usefulClasses: string[];
}

/** 去重并合并选择器/类名数组，保持顺序。 */
function mergeUnique(...arrays: (string[] | undefined)[]): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const arr of arrays) {
        if (!arr) continue;
        for (const item of arr) {
            const trimmed = item.trim();
            if (!trimmed || seen.has(trimmed)) continue;
            seen.add(trimmed);
            result.push(trimmed);
        }
    }
    return result;
}

/** 把 class 列表中的选择器转换成纯 class 名（去掉前面的点）。 */
function toClassNames(classes: string[]): string[] {
    return classes.map((c) => c.replace(/^\./, '')).filter(Boolean);
}

function buildExtractPayload(options: ExtractDomOptions | undefined, config: AgentConfig): ExtractPayload {
    const configContextClasses = getConfigValue(config, 'contextClasses');
    const configTabBarSelectors = getConfigValue(config, 'tabBarSelectors');
    const configDrawerSelectors = getConfigValue(config, 'drawerSelectors');
    const configMaskSelectors = getConfigValue(config, 'maskSelectors');

    // 全局导航：通用选择器 + 配置中的 globalNavSelector
    const globalNavSelectors = mergeUnique(
        ['nav', 'aside', '[role="navigation"]', '[role="menu"]', '.ant-menu', '.ant-layout-sider', '.ant-pro-sider', '.sidebar', '.global-nav'],
        config.globalNavSelector ? config.globalNavSelector.split(',').map((s) => s.trim()) : undefined
    );

    // 内容区容器：通用选择器 + 配置中的 contextClasses
    const contentRootSelectors = mergeUnique(
        ['.ant-layout-content', '.ant-pro-page-container', 'main', '[role="main"]', '.ant-tabs-tabpane-active', '.ant-spin-container'],
        configContextClasses
    );

    // 上下文选择器：通用选择器 + 配置中的 contextClasses
    const contextSelectors = mergeUnique(
        ['.ant-input-search', '.table-box', '.ant-tabs-tabpane-active', '.ant-layout-content', '.ant-pro-page-container', 'main', '[role="main"]', '.ant-spin-container'],
        configContextClasses
    );

    // Tab 栏、抽屉、遮罩
    const tabBarSelectors = mergeUnique(['.ant-tabs-bar', '.ant-tabs-nav'], configTabBarSelectors);
    const drawerSelectors = mergeUnique(['.ant-drawer', '.ant-drawer-content'], configDrawerSelectors);
    const maskSelectors = mergeUnique(['.ant-drawer-mask', '.ant-modal-mask', '.ant-modal-wrap'], configMaskSelectors);

    // 构造 selector 时值得保留的 class
    const usefulClasses = mergeUnique(
        ['ant-table', 'ant-input', 'ant-btn', 'ant-input-search', 'ant-layout-content', 'ant-pro-page-container', 'ant-spin-container', 'table-box'],
        toClassNames(configContextClasses)
    );

    return {
        includeBbox: options?.includeBbox,
        rootSelector: options?.rootSelector,
        globalNavSelectors,
        contentRootSelectors,
        contextSelectors,
        tabBarSelectors,
        drawerSelectors,
        maskSelectors,
        usefulClasses,
    };
}

export async function extractDomInfo(page: Page, options?: ExtractDomOptions, config?: AgentConfig): Promise<DomInfo> {
    const cfg = config ?? loadAgentConfig();
    const payload = buildExtractPayload(options, cfg);

    return page.evaluate((opts) => {
        const GLOBAL_NAV_SELECTORS = opts.globalNavSelectors;
        const CONTENT_ROOT_SELECTORS = opts.contentRootSelectors;
        const CONTEXT_SELECTORS = opts.contextSelectors;
        const TAB_BAR_SELECTORS = opts.tabBarSelectors;
        const DRAWER_SELECTORS = opts.drawerSelectors;
        const MASK_SELECTORS = opts.maskSelectors;
        const USEFUL_CLASSES = new Set(opts.usefulClasses);

        const root = opts.rootSelector ? document.querySelector(opts.rootSelector) : document;
        if (!root) {
            return { url: location.href, title: document.title, elements: [] };
        }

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
        const getContextClass = (el: Element): string | undefined => {
            let node: Element | null = el.parentElement;
            while (node) {
                if (node.matches(CONTEXT_SELECTORS.join(', '))) {
                    const cls = (node.className?.toString() ?? '').split(' ').find(Boolean);
                    return cls || node.tagName.toLowerCase();
                }
                node = node.parentElement;
            }
            return undefined;
        };
        /** 获取最近 Tab 栏容器父级的第一个 class，用于区分不同 Tab 组。 */
        const getTabBarContextClass = (el: Element): string | undefined => {
            let node: Element | null = el.parentElement;
            while (node) {
                if (node.matches(TAB_BAR_SELECTORS.join(', '))) {
                    const parent = node.parentElement;
                    if (parent) {
                        const cls = (parent.className?.toString() ?? '').split(' ').find(Boolean);
                        return cls || parent.tagName.toLowerCase();
                    }
                    return undefined;
                }
                node = node.parentElement;
            }
            return undefined;
        };
        /** 判断元素是否在抽屉内。 */
        const isInsideDrawer = (el: Element): boolean => {
            let node: Element | null = el.parentElement;
            while (node) {
                if (node.matches(DRAWER_SELECTORS.join(', '))) {
                    return true;
                }
                node = node.parentElement;
            }
            return false;
        };
        /** 判断元素是否为遮罩层。 */
        const isMaskElement = (el: Element): boolean => {
            return el.matches(MASK_SELECTORS.join(', '));
        };
        const buildSelector = (el: Element, contextClass?: string, tabBarContextClass?: string): string => {
            const tag = el.tagName.toLowerCase();
            const dataTestid = el.getAttribute('data-testid');
            if (dataTestid) return `[data-testid="${dataTestid}"]`;
            if (el.id) return `#${el.id}`;
            const cls = Array.from(el.classList)
                .filter((c) => c && ((!c.startsWith('ant-') && !c.startsWith('pro-')) || USEFUL_CLASSES.has(c)))
                .slice(0, 2)
                .join('.');
            const role = el.getAttribute('role');
            const ariaLabel = el.getAttribute('aria-label');
            const placeholder = el.getAttribute('placeholder');
            const text = (el.textContent ?? '').trim().slice(0, 40);
            let base: string;
            if (cls) {
                base = `${tag}.${cls}`;
            } else if (role && ariaLabel) {
                base = `${tag}[role="${role}"][aria-label="${ariaLabel}"]`;
            } else if (ariaLabel) {
                base = `${tag}[aria-label="${ariaLabel}"]`;
            } else if (placeholder) {
                base = `${tag}[placeholder="${placeholder}"]`;
            } else if (text) {
                base = `${tag}:has-text("${text}")`;
            } else {
                base = tag;
            }
            // Tab 选择器优先使用 Tab 栏父级 context class，提高特异性
            const scopeClass = tabBarContextClass || contextClass;
            if (scopeClass && !cls.startsWith(scopeClass)) {
                return `.${scopeClass} ${base}`;
            }
            return base;
        };
        const selector = [
            // 标准可交互元素
            'a',
            'button',
            'input',
            'select',
            'textarea',
            '[role="button"]',
            '[role="link"]',
            '[role="tab"]',
            '[role="menuitem"]',
            // Ant Design 常见控件
            '.ant-btn',
            '.ant-input',
            '.ant-tabs-tab',
            '.ant-input-search',
            '.ant-table',
            // 内容区容器与包装器
            ...CONTENT_ROOT_SELECTORS,
        ].join(', ');
        const seen = new Set<string>();
        const elements: DomElementInfo[] = [];
        for (const el of root.querySelectorAll(selector)) {
            // 跳过遮罩层，避免把不可点击的 overlay 当成操作目标
            if (isMaskElement(el)) {
                continue;
            }
            const rect = el.getBoundingClientRect();
            const visible = rect.width > 0 && rect.height > 0;
            const contextClass = getContextClass(el);
            const tabBarContextClass = getTabBarContextClass(el);
            const isInDrawer = isInsideDrawer(el);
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
                contextClass,
                tabBarContextClass,
                isInDrawer,
                selector: buildSelector(el, contextClass, tabBarContextClass),
            };
            if (opts.includeBbox && visible) {
                info.bbox = {
                    x: Math.round(rect.x),
                    y: Math.round(rect.y),
                    width: Math.round(rect.width),
                    height: Math.round(rect.height),
                };
            }
            const key = `${info.tag}|${info.text}|${info.class}|${info.id}|${info.dataTestid}|${info.isGlobalNav}|${info.contextClass ?? ''}|${info.tabBarContextClass ?? ''}|${info.isInDrawer ?? ''}`;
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
    }, payload);
}
