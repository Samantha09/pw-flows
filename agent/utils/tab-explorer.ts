/**
 * Tab 页探索辅助：点击页面内的 Tab 标签，分别采集每个 Tab 面板中的 DOM 元素。
 */
import type { Page } from '@playwright/test';
import type { DomElementInfo, DomInfo } from './dom-extractor';
import { extractDomInfo } from './dom-extractor';

export interface TabDomInfo {
    title: string;
    elements: DomElementInfo[];
}

export interface PageDomInfo extends DomInfo {
    tabs: TabDomInfo[];
}

export async function clickTabByText(page: Page, title: string): Promise<boolean> {
    const selectors = [
        `.ant-tabs-tab:has-text("${title}")`,
        `[role="tab"]:has-text("${title}")`,
        `.el-tabs__item:has-text("${title}")`,
    ];
    for (const selector of selectors) {
        const locator = page.locator(selector).first();
        const visible = await locator.isVisible().catch(() => false);
        if (visible) {
            await locator.click();
            await page.waitForTimeout(500);
            return true;
        }
    }
    return false;
}

const TAB_SELECTORS = '.ant-tabs-tab, [role="tab"], .el-tabs__item, .nav-item';

export async function extractDomWithTabs(page: Page, maxTabs = 8): Promise<DomInfo> {
    const base = await extractDomInfo(page);
    const tabs = page.locator(TAB_SELECTORS);
    const count = await tabs.count();
    const tabInfos: NonNullable<DomInfo['tabs']> = [];
    for (let i = 0; i < Math.min(count, maxTabs); i++) {
        const tab = tabs.nth(i);
        if (!(await tab.isVisible().catch(() => false))) continue;
        const title = (await tab.textContent() || `Tab${i}`).trim();
        if (tabInfos.some((t) => t.title === title)) continue;
        try {
            await tab.click();
            await page.waitForTimeout(500);
            const dom = await extractDomInfo(page);
            tabInfos.push({ title, elements: dom.elements });
        } catch {
            // ignore single tab failure
        }
    }
    return { ...base, tabs: tabInfos };
}
