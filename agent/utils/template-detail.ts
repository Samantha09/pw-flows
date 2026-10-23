import type { Page } from '@playwright/test';

/**
 * 策略模板列表页按名打开模板详情（策略设置）。
 * agent 自包含实现，选择器参考 demo-apps strategy-template.ops.ts 的 openTemplateSettingsByName，
 * 不跨目录 import（agent 是通用工具，不依赖 demo 产物）。
 * 调用方需先完成菜单导航（防护设置 → 策略模板列表页）。
 * 失败返回 false 并 console 记原因，不抛错。
 */
export async function openTemplateDetailByName(page: Page, name: string): Promise<boolean> {
    const pageRoot = page.locator('.page-risk-strategy');
    const searchInput = pageRoot.locator('.ant-input-search input');
    if (!(await searchInput.isVisible({ timeout: 5_000 }).catch(() => false))) {
        console.log('[template-detail] 搜索框不可见，可能不在策略模板列表页');
        return false;
    }

    await searchInput.fill(name);
    await searchInput.press('Enter');
    // 等表格刷新：loading 消失 + 数据行或空态出现
    await page
        .waitForFunction(() => document.querySelector('.page-risk-strategy .ant-spin-spinning') === null, {
            timeout: 15_000,
        })
        .catch(() => undefined);
    await page.waitForTimeout(500);

    const row = pageRoot.locator('.table-box .ant-table .ant-table-tbody tr').filter({ hasText: name }).first();
    if (!(await row.isVisible({ timeout: 5_000 }).catch(() => false))) {
        console.log(`[template-detail] 模板「${name}」行不存在`);
        return false;
    }

    const settingsLink = row.locator('a').filter({ hasText: '策略设置' }).first();
    if (!(await settingsLink.isVisible({ timeout: 3_000 }).catch(() => false))) {
        console.log(`[template-detail] 模板「${name}」行内无「策略设置」链接`);
        return false;
    }
    await settingsLink.click({ timeout: 10_000 });

    const detailTitle = page
        .locator('.t-commom-titlebar-box, .t-tx-title-bar')
        .filter({ hasText: '策略模板详情' })
        .first();
    const opened = await detailTitle.isVisible({ timeout: 15_000 }).catch(() => false);
    if (!opened) {
        console.log(`[template-detail] 模板「${name}」详情页未打开`);
    }
    return opened;
}
