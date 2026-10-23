/**
 * 基础防护策略单操作（动作层；定位器见 basic-protection.page.ts 实体）。
 * 供流量触发路线配置策略用（策略配置 → 发流量 → 验证命中 的第一步）。
 */
import { expect, type Locator, type Page } from '@playwright/test';
import {
    basicProtectionMocks,
    type BasicProtectionAction,
    type BasicProtectionRiskName,
} from '../../data/basic-protection.mock';
import { BasicProtectionPageEntity } from './basic-protection.page';
import {
    gotoTemplateList,
    openTemplateSettingsByName,
    searchTemplateByName,
    templateHasRow,
} from './template.ops';

const ASSERT_TIMEOUT = 5_000;
const ACTION_TIMEOUT = 5_000;
const TABLE_LOAD_TIMEOUT = 8_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const DROPDOWN_LOAD_TIMEOUT = 10_000;
const SETTINGS_APPLY_DELAY_MS = 300;

// ==================== 页面级动作（内部 helper） ====================

async function waitForTableLoaded(page: Page, entity: BasicProtectionPageEntity) {
    await expect(page.locator('.ant-tabs-tabpane-active .ant-spin-spinning')).toHaveCount(0, {
        timeout: TABLE_LOAD_TIMEOUT,
    });
    await expect(
        entity.tableBody
            .locator('tr.ant-table-row')
            .first()
            .or(entity.dataTable.locator('.ant-empty, .ant-table-placeholder').first())
    ).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
}

async function switchToBasicProtectionTab(page: Page, entity: BasicProtectionPageEntity) {
    const tab = entity.tabByText();
    await expect(tab).toBeVisible({ timeout: ASSERT_TIMEOUT });
    if (!(await tab.evaluate((el) => el.classList.contains('ant-tabs-tab-active')))) {
        await tab.click({ timeout: ACTION_TIMEOUT });
    }
    await expect(entity.activeTab).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await waitForTableLoaded(page, entity);
}

async function expectSuccessMessage(entity: BasicProtectionPageEntity) {
    await expect(entity.successMessage()).toBeVisible({ timeout: ASSERT_TIMEOUT });
}

async function isSwitchChecked(switchControl: Locator): Promise<boolean> {
    await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
    return switchControl.evaluate((el) => el.classList.contains('ant-switch-checked'));
}

async function setSwitchChecked(
    page: Page,
    entity: BasicProtectionPageEntity,
    switchControl: Locator,
    enabled: boolean
) {
    await switchControl.scrollIntoViewIfNeeded();
    const isChecked = await isSwitchChecked(switchControl);
    if (isChecked === enabled) {
        return;
    }
    await switchControl.click({ timeout: ACTION_TIMEOUT });
    await expectSuccessMessage(entity);
    await expect(switchControl).toHaveClass(
        enabled ? /ant-switch-checked/ : /^(?!.*ant-switch-checked).*$/,
        { timeout: ASSERT_TIMEOUT }
    );
    await page.waitForTimeout(SETTINGS_APPLY_DELAY_MS);
}

async function openBasicProtectionPage(page: Page, templateName: string) {
    const entity = new BasicProtectionPageEntity(page);
    await openTemplateSettingsByName(page, templateName);
    await expect(page).toHaveURL(/templateId=/, { timeout: TABLE_LOAD_TIMEOUT });
    await expect(entity.detailTitle).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    await switchToBasicProtectionTab(page, entity);
    await expect(entity.totalSwitch()).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    await expect(entity.dataTable).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    return entity;
}

async function setRiskSwitch(
    page: Page,
    entity: BasicProtectionPageEntity,
    riskName: BasicProtectionRiskName,
    switchIndex: 0 | 1,
    enabled: boolean
) {
    await switchToBasicProtectionTab(page, entity);
    const row = entity.rowByRiskName(riskName);
    await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
    const switchControl = entity.riskRowSwitch(row, switchIndex);
    await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await setSwitchChecked(page, entity, switchControl, enabled);
}

async function getRiskAction(page: Page, entity: BasicProtectionPageEntity, riskName: BasicProtectionRiskName) {
    await switchToBasicProtectionTab(page, entity);
    const row = entity.rowByRiskName(riskName);
    await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
    const selectedText = await entity
        .riskActionSelect(row)
        .locator('.ant-select-selection-selected-value, .ant-select-selection-item')
        .first()
        .innerText();
    return selectedText.trim();
}

async function setRiskActionInternal(
    page: Page,
    entity: BasicProtectionPageEntity,
    riskName: BasicProtectionRiskName,
    action: BasicProtectionAction
) {
    const currentAction = await getRiskAction(page, entity, riskName);
    if (currentAction.includes(action)) {
        return;
    }
    const row = entity.rowByRiskName(riskName);
    const select = entity.riskActionSelect(row);
    await select.scrollIntoViewIfNeeded();
    await select.locator('.ant-select-selection, .ant-select-selector').first().click({
        timeout: ACTION_TIMEOUT,
    });
    const dropdown = entity.visibleActionDropdown();
    await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await expect
        .poll(
            async () =>
                (
                    await dropdown
                        .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
                        .allInnerTexts()
                )
                    .map((text) => text.replace(/\s+/g, ' ').trim())
                    .filter(Boolean),
            {
                timeout: DROPDOWN_LOAD_TIMEOUT,
                message: `等待基础防护「${riskName}」防护措施下拉选项加载`,
            }
        )
        .toEqual([...basicProtectionMocks.actionOptions]);
    await dropdown
        .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
        .filter({ hasText: action })
        .first()
        .click({ timeout: ACTION_TIMEOUT });
    await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
    await expectSuccessMessage(entity);
    await waitForTableLoaded(page, entity);
    await expect(entity.riskActionSelect(row)).toContainText(action, { timeout: ASSERT_TIMEOUT });
    await page.waitForTimeout(SETTINGS_APPLY_DELAY_MS);
}

// ==================== 对外单操作（ops） ====================

/** 启用基础防护：总开关开 + 指定风险项 启用/告警开（可选设置防护措施）。 */
export async function enableBasicProtectionRisks(
    page: Page,
    templateName: string,
    risks: { name: BasicProtectionRiskName; action?: BasicProtectionAction }[]
) {
    const entity = await openBasicProtectionPage(page, templateName);
    await switchToBasicProtectionTab(page, entity);
    await setSwitchChecked(page, entity, entity.totalSwitch(), true);
    await expect(entity.totalSwitch()).toHaveClass(/ant-switch-checked/, { timeout: ASSERT_TIMEOUT });
    for (const risk of risks) {
        await setRiskSwitch(page, entity, risk.name, 0, true);
        await setRiskSwitch(page, entity, risk.name, 1, true);
        if (risk.action) {
            await setRiskActionInternal(page, entity, risk.name, risk.action);
        }
    }
}

/** 关闭基础防护总开关（流量触发路线的成对清理用；模板不存在则跳过）。 */
export async function disableBasicProtection(page: Page, templateName: string) {
    await gotoTemplateList(page);
    await searchTemplateByName(page, templateName);
    if (!(await templateHasRow(page, templateName))) {
        return;
    }
    const entity = await openBasicProtectionPage(page, templateName);
    await switchToBasicProtectionTab(page, entity);
    await setSwitchChecked(page, entity, entity.totalSwitch(), false);
}
