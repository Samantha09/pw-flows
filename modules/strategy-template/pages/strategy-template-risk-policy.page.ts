import { expect, type Locator, type Page } from '@playwright/test';

const ASSERT_TIMEOUT = 5_000;
const ACTION_TIMEOUT = 5_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const TABLE_LOAD_TIMEOUT = 5_000;
const SETTINGS_APPLY_DELAY_MS = 300;

export const STRATEGY_TEMPLATE_ROUTE = 'protectionSetting/strategyTemplate';
export const CONTENT_VALUE_TAB = '内容价值观';
export const PROMPT_ATTACK_TAB = '提示词攻击';
export type StrategyTemplateDetailTab = typeof CONTENT_VALUE_TAB | typeof PROMPT_ATTACK_TAB;
export type StrategyTemplateRiskAction = '拒答' | '放行';

/** 策略模板详情页中风险策略类 Tab 的通用表格操作 */
export class StrategyTemplateRiskPolicyPage {
    static readonly strategyTemplateUrl = `/apiAudit/index.html#/${STRATEGY_TEMPLATE_ROUTE}`;

    readonly detailTitle: Locator;
    readonly activeTab: Locator;
    readonly pageRoot: Locator;
    readonly tableBox: Locator;
    readonly dataTable: Locator;
    readonly tableHead: Locator;
    readonly tableBody: Locator;
    readonly pagination: Locator;

    constructor(
        protected readonly page: Page,
        private readonly tabName: StrategyTemplateDetailTab
    ) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
        this.activeTab = page.locator('.ant-tabs-tab-active').filter({
            hasText: tabName,
        });
        this.pageRoot = page.locator('.ant-tabs-tabpane-active .page-adg-audit-retrieval-list');
        this.tableBox = this.pageRoot.locator('.table-box');
        this.dataTable = this.tableBox.locator('.ant-table').first();
        this.tableHead = this.dataTable.locator('.ant-table-thead');
        this.tableBody = this.dataTable.locator('.ant-table-tbody');
        this.pagination = this.tableBox.locator('.ant-pagination');
    }

    async switchToTab(tabName = this.tabName) {
        const tab = this.page.locator('.ant-tabs-tab').filter({ hasText: tabName }).first();
        await expect(tab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        if (!(await tab.evaluate((el) => el.classList.contains('ant-tabs-tab-active')))) {
            await tab.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(
            this.page.locator('.ant-tabs-tab-active').filter({ hasText: tabName })
        ).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async expectLoaded(optionsOrTab?: { timeout?: number } | StrategyTemplateDetailTab) {
        const tabName = typeof optionsOrTab === 'string' ? optionsOrTab : this.tabName;
        const timeout =
            typeof optionsOrTab === 'object'
                ? optionsOrTab.timeout ?? ASSERT_TIMEOUT
                : ASSERT_TIMEOUT;
        await expect(this.detailTitle).toBeVisible({ timeout });
        await expect(
            this.page.locator('.ant-tabs-tab-active').filter({ hasText: tabName })
        ).toBeVisible({ timeout });
        await expect(this.pageRoot).toBeVisible({ timeout });
        await expect(this.dataTable).toBeVisible({ timeout });
    }

    async expectPolicySwitchEnabled() {
        const policySwitch = this.totalSwitch();
        await expect(policySwitch).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(policySwitch).toBeEnabled({ timeout: ASSERT_TIMEOUT });
        await expect(policySwitch).toHaveClass(/ant-switch-checked/, {
            timeout: ASSERT_TIMEOUT,
        });
    }

    async expectTableColumns(columns: readonly string[]) {
        for (const column of columns) {
            await expect(this.tableHead.getByText(column, { exact: true })).toBeVisible({
                timeout: ASSERT_TIMEOUT,
            });
        }
    }

    async waitForTableLoaded() {
        await expect(this.tableBox.locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        });
    }

    async expectTableHasRowsOrEmpty() {
        const dataRow = this.tableBody.locator('tr.ant-table-row').first();
        const empty = this.dataTable.locator('.ant-empty, .ant-table-placeholder');
        await expect(dataRow.or(empty).first()).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async expectFirstDataRowStructureIfPresent() {
        const firstRow = this.tableBody.locator('tr.ant-table-row').first();
        if (!(await firstRow.isVisible().catch(() => false))) {
            return;
        }
        const cells = firstRow.locator('td');
        await expect
            .poll(async () => cells.count(), { timeout: ASSERT_TIMEOUT })
            .toBeGreaterThanOrEqual(4);
        for (let i = 0; i < 4; i++) {
            const cell = cells.nth(i);
            await expect
                .poll(
                    async () => {
                        const text = (await cell.innerText().catch(() => '')).trim();
                        const controlCount = await cell
                            .locator(
                                '.ant-switch, .ant-select, button, input, textarea, .ant-radio-wrapper, .ant-checkbox-wrapper'
                            )
                            .count()
                            .catch(() => 0);
                        return text.length > 0 || controlCount > 0;
                    },
                    { timeout: ASSERT_TIMEOUT }
                )
                .toBe(true);
        }
    }

    async changePageSize(optionLabel: string) {
        const sizeChanger = this.pagination.locator('.ant-pagination-options-size-changer');
        await expect(sizeChanger).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await sizeChanger.click({ timeout: ACTION_TIMEOUT });
        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .last();
        await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await dropdown.getByText(optionLabel, { exact: true }).click({ timeout: ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
        await this.waitForTableLoaded();
    }

    async setTotalSwitch(enabled: boolean, tabName = this.tabName) {
        await this.switchToTab(tabName);
        await this.setSwitchChecked(this.totalSwitch(), enabled);
        await this.expectTotalSwitch(enabled, tabName);
    }

    async expectTotalSwitch(enabled: boolean, tabName = this.tabName) {
        await this.switchToTab(tabName);
        const switchControl = this.totalSwitch();
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(switchControl).toHaveClass(
            enabled ? /ant-switch-checked/ : /^(?!.*ant-switch-checked).*$/,
            { timeout: ASSERT_TIMEOUT }
        );
    }

    async expectRiskRowVisible(riskName: string) {
        await this.waitForTableLoaded();
        await expect(this.rowByRiskName(riskName)).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async setRiskEnabled(riskName: string, enabled: boolean, tabName = this.tabName) {
        await this.switchToTab(tabName);
        await this.waitForTableLoaded();
        await this.setSwitchChecked(await this.riskRowSwitch(riskName, 0), enabled);
    }

    async setRiskAlertEnabled(riskName: string, enabled: boolean, tabName = this.tabName) {
        await this.switchToTab(tabName);
        await this.waitForTableLoaded();
        await this.setSwitchChecked(await this.riskRowSwitch(riskName, 1), enabled);
    }

    async getRiskAction(riskName: string, tabName = this.tabName): Promise<string> {
        await this.switchToTab(tabName);
        await this.waitForTableLoaded();
        const select = await this.riskActionSelect(riskName);
        const selectedText = await select
            .locator('.ant-select-selection-selected-value, .ant-select-selection-item')
            .first()
            .innerText();
        return selectedText.trim();
    }

    async setRiskAction(
        riskName: string,
        action: StrategyTemplateRiskAction,
        tabName = this.tabName
    ) {
        await this.switchToTab(tabName);
        await this.waitForTableLoaded();
        const currentAction = await this.getRiskAction(riskName, tabName);
        if (currentAction.includes(action)) {
            return;
        }

        const select = await this.riskActionSelect(riskName);
        await select.scrollIntoViewIfNeeded();
        await select.click({ timeout: ACTION_TIMEOUT });
        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .last();
        await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await dropdown
            .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: action })
            .first()
            .click({ timeout: ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
        await expect(await this.riskActionSelect(riskName)).toContainText(action, {
            timeout: ASSERT_TIMEOUT,
        });
        await this.page.waitForTimeout(SETTINGS_APPLY_DELAY_MS);
    }

    private totalSwitch(): Locator {
        return this.activePane().locator('.ant-switch').first();
    }

    private activePane(): Locator {
        return this.page.locator('.ant-tabs-tabpane-active').first();
    }

    private rowByRiskName(riskName: string): Locator {
        return this.tableBody
            .locator('tr.ant-table-row')
            .filter({
                has: this.page.getByText(riskName, { exact: true }),
            })
            .first();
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

    private async riskRowSwitch(riskName: string, switchIndex: 0 | 1): Promise<Locator> {
        const row = this.rowByRiskName(riskName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const switchControl = row.locator('.ant-switch').nth(switchIndex);
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return switchControl;
    }

    private async riskActionSelect(riskName: string): Promise<Locator> {
        const row = this.rowByRiskName(riskName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const select = row.locator('.ant-select').first();
        await expect(select).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return select;
    }
}
