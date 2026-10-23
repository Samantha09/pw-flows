import { expect, type Locator, type Page } from '@playwright/test';
import {
    basicProtectionMocks,
    type BasicProtectionAction,
    type BasicProtectionRiskName,
} from '../../../data/basic-protection.mock';
import { StrategyTemplatePage } from './protection-setting-strategy-template.page';

const ASSERT_TIMEOUT = 5_000;
const ACTION_TIMEOUT = 5_000;
const TABLE_LOAD_TIMEOUT = 8_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const DROPDOWN_LOAD_TIMEOUT = 10_000;
const SETTINGS_APPLY_DELAY_MS = 300;

export const BASIC_PROTECTION_TAB = '基础防护';

export type BasicProtectionRiskState = {
    riskName: BasicProtectionRiskName;
    riskLevel: string;
    enabled: boolean;
    alertEnabled: boolean;
    action: string;
};

/** 防护设置 - 策略模板详情 - 基础防护 */
export class BasicProtectionStrategyTemplatePage {
    readonly detailTitle: Locator;
    readonly activeTab: Locator;
    readonly activePane: Locator;
    readonly pageRoot: Locator;
    readonly tableBox: Locator;
    readonly dataTable: Locator;
    readonly tableHead: Locator;
    readonly tableBody: Locator;

    constructor(private readonly page: Page) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
        this.activeTab = page.locator('.ant-tabs-tab-active').filter({
            hasText: BASIC_PROTECTION_TAB,
        });
        this.activePane = page.locator('.ant-tabs-tabpane-active').first();
        this.pageRoot = this.activePane.locator('.page-adg-audit-retrieval-list').first();
        this.tableBox = this.activePane.locator('.table-box').first();
        this.dataTable = this.tableBox.locator('.ant-table').first();
        this.tableHead = this.dataTable.locator('.ant-table-thead');
        this.tableBody = this.dataTable.locator('.ant-table-tbody');
    }

    async openTemplateBasicProtectionPage(templateName: string) {
        const templatePage = new StrategyTemplatePage(this.page);
        await templatePage.openTemplateSettingsByName(templateName);
        await expect(this.page).toHaveURL(/templateId=/, { timeout: TABLE_LOAD_TIMEOUT });
        await expect(this.detailTitle).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
        await this.switchToBasicProtectionTab();
        await this.expectLoaded({ timeout: TABLE_LOAD_TIMEOUT });
    }

    async switchToBasicProtectionTab() {
        const tab = this.page
            .locator('.ant-tabs-tab')
            .filter({ hasText: BASIC_PROTECTION_TAB })
            .first();
        await expect(tab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        if (!(await tab.evaluate((el) => el.classList.contains('ant-tabs-tab-active')))) {
            await tab.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(this.activeTab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.waitForTableLoaded();
    }

    async expectLoaded(options?: { timeout?: number }) {
        const timeout = options?.timeout ?? ASSERT_TIMEOUT;
        await expect(this.detailTitle).toBeVisible({ timeout });
        await expect(this.activeTab).toBeVisible({ timeout });
        await expect(this.totalSwitch()).toBeVisible({ timeout });
        await expect(this.dataTable).toBeVisible({ timeout });
        for (const column of ['风险名称', '风险等级', '是否启用', '告警', '防护措施']) {
            await expect(this.tableHead.getByText(column, { exact: true })).toBeVisible({
                timeout,
            });
        }
    }

    async waitForTableLoaded() {
        await expect(this.activePane.locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        });
        await expect(
            this.tableBody.locator('tr.ant-table-row').first().or(
                this.dataTable.locator('.ant-empty, .ant-table-placeholder').first()
            )
        ).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    }

    async getTotalSwitchState(): Promise<boolean> {
        return this.isSwitchChecked(this.totalSwitch());
    }

    async setTotalSwitch(enabled: boolean) {
        await this.switchToBasicProtectionTab();
        await this.setSwitchChecked(this.totalSwitch(), enabled);
        await this.expectTotalSwitch(enabled);
    }

    async expectTotalSwitch(enabled: boolean) {
        await this.switchToBasicProtectionTab();
        await expect(this.totalSwitch()).toHaveClass(
            enabled ? /ant-switch-checked/ : /^(?!.*ant-switch-checked).*$/,
            { timeout: ASSERT_TIMEOUT }
        );
    }

    async expectRiskRowsExactly() {
        await this.waitForTableLoaded();
        const rowCount = await this.tableBody.locator('tr.ant-table-row').count();
        expect(rowCount, '基础防护风险项行数应为 9').toBe(
            basicProtectionMocks.riskRows.length
        );
        for (const riskName of basicProtectionMocks.riskRows) {
            await this.expectRiskRowVisible(riskName);
        }
    }

    async expectRiskRowVisible(riskName: BasicProtectionRiskName) {
        await this.waitForTableLoaded();
        await expect(this.rowByRiskName(riskName)).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async getRiskState(riskName: BasicProtectionRiskName): Promise<BasicProtectionRiskState> {
        await this.expectRiskRowVisible(riskName);
        return {
            riskName,
            riskLevel: await this.getRiskLevel(riskName),
            enabled: await this.getRiskEnabled(riskName),
            alertEnabled: await this.getRiskAlertEnabled(riskName),
            action: await this.getRiskAction(riskName),
        };
    }

    async expectRiskDefaultState(riskName: BasicProtectionRiskName) {
        const state = await this.getRiskState(riskName);
        expect(state.riskLevel, `基础防护「${riskName}」风险等级`).toBe(
            basicProtectionMocks.defaultRiskLevel
        );
        expect(state.enabled, `基础防护「${riskName}」是否启用`).toBe(true);
        expect(state.alertEnabled, `基础防护「${riskName}」告警开关`).toBe(true);
        expect(state.action, `基础防护「${riskName}」防护措施`).toContain(
            basicProtectionMocks.defaultAction
        );
    }

    async initializeRiskDefaultState(riskName: BasicProtectionRiskName) {
        await this.setRiskEnabled(riskName, true);
        await this.setRiskAlertEnabled(riskName, true);
        await this.setRiskAction(riskName, basicProtectionMocks.defaultAction);
    }

    async getRiskLevel(riskName: BasicProtectionRiskName): Promise<string> {
        const cell = await this.cellByColumn(riskName, '风险等级');
        return (await cell.innerText()).replace(/\s+/g, ' ').trim();
    }

    async getRiskEnabled(riskName: BasicProtectionRiskName): Promise<boolean> {
        return this.isSwitchChecked(await this.riskRowSwitch(riskName, 0));
    }

    async setRiskEnabled(riskName: BasicProtectionRiskName, enabled: boolean) {
        await this.switchToBasicProtectionTab();
        await this.setSwitchChecked(await this.riskRowSwitch(riskName, 0), enabled);
    }

    async getRiskAlertEnabled(riskName: BasicProtectionRiskName): Promise<boolean> {
        return this.isSwitchChecked(await this.riskRowSwitch(riskName, 1));
    }

    async setRiskAlertEnabled(riskName: BasicProtectionRiskName, enabled: boolean) {
        await this.switchToBasicProtectionTab();
        await this.setSwitchChecked(await this.riskRowSwitch(riskName, 1), enabled);
    }

    async getRiskAction(riskName: BasicProtectionRiskName): Promise<string> {
        await this.switchToBasicProtectionTab();
        const select = await this.riskActionSelect(riskName);
        const selectedText = await select
            .locator('.ant-select-selection-selected-value, .ant-select-selection-item')
            .first()
            .innerText();
        return selectedText.trim();
    }

    async setRiskAction(riskName: BasicProtectionRiskName, action: BasicProtectionAction) {
        await this.switchToBasicProtectionTab();
        const currentAction = await this.getRiskAction(riskName);
        if (currentAction.includes(action)) {
            return;
        }

        const dropdown = await this.openRiskActionDropdown(riskName);
        await dropdown
            .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: action })
            .first()
            .click({ timeout: ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
        await this.expectSuccessMessage();
        await this.waitForTableLoaded();
        await expect(await this.riskActionSelect(riskName)).toContainText(action, {
            timeout: ASSERT_TIMEOUT,
        });
        await this.page.waitForTimeout(SETTINGS_APPLY_DELAY_MS);
    }

    async expectRiskActionOptions(riskName: BasicProtectionRiskName) {
        await this.switchToBasicProtectionTab();
        const dropdown = await this.openRiskActionDropdown(riskName);
        const optionTexts = await this.getActionDropdownOptionTexts(dropdown);
        expect(optionTexts, `基础防护「${riskName}」防护措施下拉选项`).toEqual([
            ...basicProtectionMocks.actionOptions,
        ]);
        await this.page.keyboard.press('Escape');
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
    }

    private totalSwitch(): Locator {
        return this.activePane.locator('.ant-switch').first();
    }

    private rowByRiskName(riskName: BasicProtectionRiskName): Locator {
        return this.tableBody
            .locator('tr.ant-table-row')
            .filter({
                has: this.page.getByText(riskName, { exact: true }),
            })
            .first();
    }

    private async cellByColumn(
        riskName: BasicProtectionRiskName,
        columnName: string
    ): Promise<Locator> {
        const row = this.rowByRiskName(riskName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const headers = (await this.tableHead.locator('th').allInnerTexts()).map((text) =>
            text.replace(/\s+/g, ' ').trim()
        );
        const columnIndex = headers.findIndex(
            (header) => header === columnName || header.includes(columnName)
        );
        if (columnIndex < 0) {
            throw new Error(
                `基础防护表格未找到列「${columnName}」，当前表头：${JSON.stringify(headers)}`
            );
        }
        return row.locator('td').nth(columnIndex);
    }

    private async riskRowSwitch(
        riskName: BasicProtectionRiskName,
        switchIndex: 0 | 1
    ): Promise<Locator> {
        const row = this.rowByRiskName(riskName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const switchControl = row.locator('.ant-switch').nth(switchIndex);
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return switchControl;
    }

    private async riskActionSelect(riskName: BasicProtectionRiskName): Promise<Locator> {
        const row = this.rowByRiskName(riskName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const select = row.locator('.ant-select').first();
        await expect(select).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return select;
    }

    private async openRiskActionDropdown(
        riskName: BasicProtectionRiskName
    ): Promise<Locator> {
        const select = await this.riskActionSelect(riskName);
        await select.scrollIntoViewIfNeeded();
        await select
            .locator('.ant-select-selection, .ant-select-selector')
            .first()
            .click({ timeout: ACTION_TIMEOUT });

        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden):visible')
            .last();
        await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect
            .poll(() => this.getActionDropdownOptionTexts(dropdown), {
                timeout: DROPDOWN_LOAD_TIMEOUT,
                message: `等待基础防护「${riskName}」防护措施下拉选项加载`,
            })
            .toEqual([...basicProtectionMocks.actionOptions]);
        return dropdown;
    }

    private async getActionDropdownOptionTexts(dropdown: Locator): Promise<string[]> {
        return (
            await dropdown
                .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
                .allInnerTexts()
        )
            .map((text) => text.replace(/\s+/g, ' ').trim())
            .filter(Boolean);
    }

    private async isSwitchChecked(switchControl: Locator): Promise<boolean> {
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return switchControl.evaluate((el) => el.classList.contains('ant-switch-checked'));
    }

    private async setSwitchChecked(switchControl: Locator, enabled: boolean) {
        await switchControl.scrollIntoViewIfNeeded();
        const isChecked = await this.isSwitchChecked(switchControl);
        if (isChecked === enabled) {
            return;
        }
        await switchControl.click({ timeout: ACTION_TIMEOUT });
        await this.expectSuccessMessage();
        await expect(switchControl).toHaveClass(
            enabled ? /ant-switch-checked/ : /^(?!.*ant-switch-checked).*$/,
            { timeout: ASSERT_TIMEOUT }
        );
        await this.page.waitForTimeout(SETTINGS_APPLY_DELAY_MS);
    }

    private async expectSuccessMessage() {
        const message = this.page
            .locator('.ant-message-notice-content')
            .filter({ hasText: /成功|success/i })
            .last();
        await expect(message).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }
}
