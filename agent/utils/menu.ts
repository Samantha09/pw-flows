/**
 * 菜单交互辅助：通过左侧/顶部导航菜单点击进入指定页面。
 * 适用于 SPA 中直接 goto 无法渲染内容区，或子菜单需要先展开父菜单的场景。
 */
import type { Page } from '@playwright/test';
import { loadAgentConfig, getConfigValue, type AgentConfig } from '../config/agent-config';

function escapeRegex(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 优先按“精确文本”匹配元素；如果失败则退回到子串匹配。 */
async function clickByExactText(
    page: Page,
    baseSelector: string,
    title: string
): Promise<boolean> {
    const base = page.locator(baseSelector);
    // 先尝试正则精确匹配（允许首尾空白）
    const exact = base.filter({
        hasText: new RegExp(`^\\s*${escapeRegex(title)}\\s*$`),
    });
    if (await exact.first().isVisible().catch(() => false)) {
        await exact.first().click();
        return true;
    }
    // 退回到 hasText 子串匹配
    const substring = base.filter({ hasText: title });
    if (await substring.first().isVisible().catch(() => false)) {
        await substring.first().click();
        return true;
    }
    return false;
}

/** 判断某个父菜单是否已经展开。 */
async function isSubmenuOpen(page: Page, title: string): Promise<boolean> {
    const parentLi = page
        .locator('.ant-menu-submenu')
        .filter({
            has: page.locator('.ant-menu-submenu-title', {
                hasText: new RegExp(`^\\s*${escapeRegex(title)}\\s*$`),
            }),
        })
        .first();
    return parentLi
        .evaluate((el) =>
            el.classList.contains('ant-menu-submenu-open') ||
            el.classList.contains('ant-menu-submenu-active') ||
            el.classList.contains('ant-menu-submenu-selected')
        )
        .catch(() => false);
}

function buildFallbackSelectors(config: AgentConfig, title: string): string[] {
    if (config.menuFallbackSelectors && config.menuFallbackSelectors.length > 0) {
        return config.menuFallbackSelectors.map((sel) => sel.replace(/\$\{title\}/g, title));
    }
    const globalNav = config.globalNavSelector?.trim();
    const selectors = ['button', '[role="menuitem"]'];
    if (globalNav) {
        selectors.push(`${globalNav} [title="${title}"]`);
    }
    return selectors;
}

/** 点击侧边栏或顶部菜单中显示文本为 title 的菜单项。
 * 若提供了 parentTitles，会先依次点击父菜单以展开子菜单，再点击目标项。
 */
export async function clickMenuItemByText(
    page: Page,
    title: string,
    parentTitles: string[] = [],
    config?: AgentConfig
): Promise<boolean> {
    const cfg = config ?? loadAgentConfig();

    // 1. 展开所有父菜单（已展开的跳过，避免重复点击导致折叠）
    for (const parent of parentTitles) {
        if (await isSubmenuOpen(page, parent)) {
            continue;
        }
        const ok = await clickByExactText(page, '.ant-menu-submenu-title', parent);
        if (ok) {
            await page.waitForTimeout(300);
        }
    }

    // 2. 优先点击叶子菜单项（子菜单下的 .ant-menu-item）
    const leafSelectors = ['.ant-menu-sub .ant-menu-item', '.ant-menu-item', 'a'];
    for (const selector of leafSelectors) {
        if (await clickByExactText(page, selector, title)) {
            return true;
        }
    }

    // 3. 兜底：使用配置中的 fallback 选择器
    const fallbackSelectors = buildFallbackSelectors(cfg, title);
    for (const selector of fallbackSelectors) {
        if (await clickByExactText(page, selector, title)) {
            return true;
        }
    }

    return false;
}

/** 等待页面内容区出现可见子元素，表示菜单点击后内容已加载。
 *  会额外等待内容区内的 Ant Design 加载 spinner 消失，避免在空转时采集 DOM。
 */
export async function waitForContentLoaded(page: Page, timeout = 15_000, config?: AgentConfig): Promise<void> {
    const cfg = config ?? loadAgentConfig();
    const contentSelector = getConfigValue(cfg, 'contentSelector');
    const spinnerSelector = getConfigValue(cfg, 'spinnerSelector');

    const content = page.locator(contentSelector).first();
    const exists = await content.count().catch(() => 0);
    if (exists === 0) {
        return;
    }
    try {
        await content.waitFor({ state: 'visible', timeout });
        const selector = await content.evaluate((el) => {
            const tag = el.tagName.toLowerCase();
            const cls = el.className ? `.${el.className.toString().split(' ').join('.')}` : '';
            return `${tag}${cls}`;
        });
        // 额外等待内容区内部出现至少一个可见子元素
        await page.waitForFunction(
            (sel) => {
                const el = document.querySelector(sel);
                return el && el.children.length > 0;
            },
            selector,
            { timeout }
        );
        // 等待内容区内的加载 spinner 消失
        await page.waitForFunction(
            ({ sel, spinSel }: { sel: string; spinSel: string }) => {
                const el = document.querySelector(sel);
                if (!el) return true;
                return el.querySelectorAll(spinSel).length === 0;
            },
            { sel: selector, spinSel: spinnerSelector },
            { timeout }
        );
    } catch {
        // 兜底：直接返回，不阻塞后续流程
    }
}
