/**
 * 页面录制器：挂在 Playwright page 上，自动记录用户（或 Agent）在页面上的交互动作。
 * 记录结果可用于生成可运行的录制脚本（见 recorder raw 产物），或供 PageMiner 二次生成 page entity。
 * 录制器在 Node 侧维护动作列表，跨页导航时通过 pull() 主动拉取，避免新页面初始化丢失历史动作。
 */
import type { Page } from '@playwright/test';

export interface RecordedTarget {
    tag: string;
    text?: string;
    ariaLabel?: string;
    placeholder?: string;
    dataTestid?: string;
    id?: string;
    class?: string;
    role?: string;
    name?: string;
    type?: string;
    /** 目标元素是否位于全局导航/侧边栏中 */
    isGlobalNav: boolean;
    /** 基于 data-testid/id/class/role/text 自动计算出的推荐选择器（供生成脚本参考） */
    selector?: string;
}

export interface RecordedAction {
    type: 'click' | 'fill' | 'select' | 'keydown' | 'tab' | 'navigate';
    timestamp: number;
    url: string;
    title: string;
    target: RecordedTarget;
    value?: string;
    key?: string;
}

export interface RecorderHandle {
    /** 把页面中已记录的动作拉取到 Node 侧，并可选择是否清空页面侧缓存 */
    pull: (options?: { clear?: boolean }) => Promise<RecordedAction[]>;
    /** 获取当前 Node 侧累积的所有动作 */
    getActions: () => RecordedAction[];
    /** 停止录制并返回全部动作 */
    stop: () => Promise<RecordedAction[]>;
    /** 清空 Node 侧和页面侧的动作 */
    clear: () => Promise<void>;
}

/** 在浏览器页面中初始化录制器。此函数会被序列化到页面上下文执行，不能引用外部变量。 */
function initRecorderInPage(): void {
    const w = window as unknown as {
        __agentRecorderInstalled?: boolean;
        __agentRecorderActions?: RecordedAction[];
    };
    if (w.__agentRecorderInstalled) return;
    w.__agentRecorderInstalled = true;
    w.__agentRecorderActions = [];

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

    function isInsideGlobalNav(el: EventTarget | null): boolean {
        if (!(el instanceof Element)) return false;
        let node: Element | null = el;
        while (node) {
            if (node.matches?.(GLOBAL_NAV_SELECTORS.join(', '))) {
                return true;
            }
            node = node.parentElement;
        }
        return false;
    }

    function getElementText(el: Element): string {
        return (el.textContent ?? '').trim().slice(0, 120);
    }

    function buildSelector(el: Element): string {
        const tag = el.tagName.toLowerCase();
        const dataTestid = el.getAttribute('data-testid');
        if (dataTestid) return `[data-testid="${dataTestid}"]`;
        if (el.id) return `#${el.id}`;
        const cls = Array.from(el.classList)
            .filter((c) => c && !c.startsWith('ant-') && !c.startsWith('pro-'))
            .slice(0, 2)
            .join('.');
        if (cls) return `${tag}.${cls}`;
        const role = el.getAttribute('role');
        const text = getElementText(el);
        if (role && text) return `${tag}[role="${role}"]:has-text("${text}")`;
        if (text) return `${tag}:has-text("${text}")`;
        return tag;
    }

    function buildTarget(el: EventTarget | null): RecordedTarget {
        if (!(el instanceof Element)) {
            return { tag: 'unknown', isGlobalNav: false };
        }
        return {
            tag: el.tagName.toLowerCase(),
            text: getElementText(el) || undefined,
            ariaLabel: el.getAttribute('aria-label') ?? undefined,
            placeholder: el.getAttribute('placeholder') ?? undefined,
            dataTestid: el.getAttribute('data-testid') ?? undefined,
            id: el.id || undefined,
            class: Array.from(el.classList).join(' ') || undefined,
            role: el.getAttribute('role') ?? undefined,
            name: el.getAttribute('name') ?? undefined,
            type: el.getAttribute('type') ?? undefined,
            isGlobalNav: isInsideGlobalNav(el),
            selector: buildSelector(el),
        };
    }

    function pushAction(
        type: RecordedAction['type'],
        event: Event,
        extra?: { value?: string; key?: string }
    ): void {
        const action: RecordedAction = {
            type,
            timestamp: Date.now(),
            url: location.href,
            title: document.title,
            target: buildTarget(event.target),
            value: extra?.value,
            key: extra?.key,
        };
        w.__agentRecorderActions?.push(action);
    }

    // 捕获阶段监听，确保能记录事件发生
    document.addEventListener(
        'click',
        (e) => {
            pushAction('click', e);
        },
        true
    );

    document.addEventListener(
        'input',
        (e) => {
            const target = e.target;
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
                pushAction('fill', e, { value: target.value });
            }
        },
        true
    );

    document.addEventListener(
        'change',
        (e) => {
            const target = e.target;
            let value: string | undefined;
            if (target instanceof HTMLSelectElement) {
                value = Array.from(target.selectedOptions)
                    .map((o) => o.text)
                    .join(',');
            } else if (target instanceof HTMLInputElement) {
                value = target.value;
            }
            pushAction('select', e, { value });
        },
        true
    );

    document.addEventListener(
        'keydown',
        (e) => {
            if (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab') {
                pushAction('keydown', e, { key: e.key });
            }
        },
        true
    );

    // 监听 URL 变化（hashchange / popstate）作为 navigate 动作
    window.addEventListener('hashchange', (e) => {
        w.__agentRecorderActions?.push({
            type: 'navigate',
            timestamp: Date.now(),
            url: location.href,
            title: document.title,
            target: { tag: 'window', isGlobalNav: false },
            value: e.newURL,
        });
    });
}

/** 读取页面中记录的动作列表 */
async function readActionsFromPage(page: Page): Promise<RecordedAction[]> {
    return page.evaluate(() => {
        const w = window as unknown as { __agentRecorderActions?: RecordedAction[] };
        return w.__agentRecorderActions ?? [];
    });
}

/** 在指定 page 上启动录制。
 * 对新打开的页面也会自动安装录制器（通过 addInitScript）。
 * Node 侧会维护一份动作缓存，跨页导航时调用 pull() 即可保留历史记录。
 */
export async function startRecording(page: Page): Promise<RecorderHandle> {
    await page.addInitScript(initRecorderInPage);
    await page.evaluate(initRecorderInPage).catch(() => {
        // 当前页面可能处于不可执行状态，忽略
    });

    const nodeActions: RecordedAction[] = [];
    const seenTimestamps = new Set<number>();

    const pull = async (options?: { clear?: boolean }): Promise<RecordedAction[]> => {
        const pageActions = await readActionsFromPage(page);
        for (const action of pageActions) {
            if (seenTimestamps.has(action.timestamp)) continue;
            seenTimestamps.add(action.timestamp);
            nodeActions.push(action);
        }
        if (options?.clear) {
            await page.evaluate(() => {
                const w = window as unknown as { __agentRecorderActions?: RecordedAction[] };
                w.__agentRecorderActions = [];
            });
        }
        return nodeActions.slice();
    };

    return {
        pull,
        getActions: () => nodeActions.slice(),
        stop: async () => {
            await pull();
            return nodeActions.slice();
        },
        clear: async () => {
            nodeActions.length = 0;
            seenTimestamps.clear();
            await page.evaluate(() => {
                const w = window as unknown as { __agentRecorderActions?: RecordedAction[] };
                w.__agentRecorderActions = [];
            });
        },
    };
}

/** 手动追加一个 navigate 动作（用于记录 Agent 显式调用 page.goto 的入口）。 */
export async function recordNavigate(page: Page, url: string): Promise<void> {
    await page.evaluate(
        (u) => {
            const w = window as unknown as { __agentRecorderActions?: RecordedAction[] };
            w.__agentRecorderActions?.push({
                type: 'navigate',
                timestamp: Date.now(),
                url: location.href,
                title: document.title,
                target: { tag: 'window', isGlobalNav: false },
                value: u,
            });
        },
        url
    );
}
