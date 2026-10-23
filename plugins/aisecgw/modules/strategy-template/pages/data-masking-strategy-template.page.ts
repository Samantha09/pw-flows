import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import {
    dataMaskingMocks,
    type DataMaskingRuleFormMock,
} from '../../../data/data-masking.mock';
import { StrategyTemplatePage } from './protection-setting-strategy-template.page';

const ASSERT_TIMEOUT = 5_000;
const ACTION_TIMEOUT = 5_000;
const TABLE_LOAD_TIMEOUT = 5_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const SETTINGS_APPLY_DELAY_MS = 300;
const SELECT_FIELD_POLL_INTERVAL_MS = 100;

export const DATA_MASKING_TAB = '数据脱敏';

export type DataMaskingBatchOperation =
    | '批量启用'
    | '批量停用'
    | '批量开启告警'
    | '批量关闭告警'
    | string;

/** 防护设置 - 策略模板详情 - 数据脱敏 */
export class DataMaskingStrategyTemplatePage {
    readonly detailTitle: Locator;
    readonly activeTab: Locator;
    readonly activePane: Locator;
    readonly tableBox: Locator;
    readonly dataTable: Locator;
    readonly tableHead: Locator;
    readonly tableBody: Locator;
    readonly addButton: Locator;
    readonly sensitiveLabelSettingsButton: Locator;
    readonly batchOperationButton: Locator;
    readonly modal: Locator;

    constructor(private readonly page: Page) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
        this.activeTab = page.locator('.ant-tabs-tab-active').filter({ hasText: DATA_MASKING_TAB });
        this.activePane = page.locator('.ant-tabs-tabpane-active').first();
        this.tableBox = this.activePane.locator('.table-box').first();
        this.dataTable = this.activePane.locator('.ant-table').first();
        this.tableHead = this.dataTable.locator('.ant-table-thead');
        this.tableBody = this.dataTable.locator('.ant-table-tbody');
        this.addButton = this.activePane.getByRole('button', { name: /添加/ }).first();
        this.sensitiveLabelSettingsButton = this.activePane
            .getByRole('button', { name: /敏感标签设置/ })
            .first();
        this.batchOperationButton = this.activePane
            .getByRole('button', { name: /批量操作/ })
            .first();
        this.modal = page.locator('.ant-modal-content:visible').filter({ hasText: /规则名称|敏感标签/ }).last();
    }

    async openTemplateDataMaskingPage(templateName: string) {
        const templatePage = new StrategyTemplatePage(this.page);
        await templatePage.openTemplateSettingsByName(templateName);
        await expect(this.page).toHaveURL(/templateId=/, { timeout: TABLE_LOAD_TIMEOUT });
        await expect(this.detailTitle).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
        await this.switchToDataMaskingTab();
        await this.expectLoaded({ timeout: TABLE_LOAD_TIMEOUT });
    }

    async switchToDataMaskingTab() {
        const tab = this.page.locator('.ant-tabs-tab').filter({ hasText: DATA_MASKING_TAB }).first();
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
        await expect(this.activePane.getByText('数据脱敏策略总开关')).toBeVisible({ timeout });
        await expect(this.totalSwitch()).toBeVisible({ timeout });
        await expect(this.searchInput()).toBeVisible({ timeout });
        await expect(this.addButton).toBeVisible({ timeout });
        await expect(this.sensitiveLabelSettingsButton).toBeVisible({ timeout });
        await expect(this.batchOperationButton).toBeVisible({ timeout });
        await expect(this.dataTable).toBeVisible({ timeout });
    }

    async expectTableColumns(columns: readonly string[] = dataMaskingMocks.tableColumns) {
        const headers = (await this.tableHead.locator('th').allInnerTexts()).map((text) =>
            text.replace(/\s+/g, ' ').trim()
        );
        for (const column of columns) {
            expect(
                headers.some((header) => header === column || header.includes(column)),
                `数据脱敏表格应包含表头「${column}」，当前表头：${JSON.stringify(headers)}`
            ).toBe(true);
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

    async expectBuiltInRules() {
        for (const sample of dataMaskingMocks.builtInSamples) {
            await this.searchByRuleName(sample.ruleName);
            await this.expectRuleRowVisible(sample.ruleName);
            await expect(this.rowByRuleName(sample.ruleName)).toContainText(dataMaskingMocks.sourceBuiltIn, {
                timeout: ASSERT_TIMEOUT,
            });
            await expect(this.rowByRuleName(sample.ruleName)).toContainText(sample.original, {
                timeout: ASSERT_TIMEOUT,
            });
        }
        await this.clearSearch();
    }

    async searchByRuleName(ruleName: string) {
        const input = this.searchInput();
        await input.fill(ruleName, { timeout: ACTION_TIMEOUT });
        await input.press('Enter');
        await this.waitForTableLoaded();
    }

    async clearSearch() {
        const input = this.searchInput();
        await input.fill('', { timeout: ACTION_TIMEOUT });
        await input.press('Enter');
        await this.waitForTableLoaded();
    }

    async refreshTable() {
        const refreshIcon = this.activePane.locator('.t-table-tooltip .anticon').first();
        if (await refreshIcon.isVisible().catch(() => false)) {
            await refreshIcon.click({ timeout: ACTION_TIMEOUT });
        } else {
            await this.page.reload({ waitUntil: 'domcontentloaded' });
            await this.switchToDataMaskingTab();
        }
        await this.waitForTableLoaded();
    }

    async expectEmptyResult() {
        await expect
            .poll(
                async () => {
                    const emptyVisible = await this.dataTable
                        .locator('.ant-empty, .ant-table-placeholder, .ant-empty-description')
                        .first()
                        .isVisible()
                        .catch(() => false);
                    if (emptyVisible) {
                        return true;
                    }
                    return (await this.tableBody.locator('tr.ant-table-row').count()) === 0;
                },
                { timeout: ASSERT_TIMEOUT, message: '数据脱敏规则列表未展示空结果' }
            )
            .toBe(true);
    }

    async assertPaginationOrAnnotate(testInfo: TestInfo) {
        const pagination = this.activePane.locator('.ant-pagination').first();
        if (!(await pagination.isVisible().catch(() => false))) {
            testInfo.annotations.push({
                type: '分页前置条件',
                description: dataMaskingMocks.annotations.missingPagination,
            });
            return false;
        }

        const next = pagination.locator('.ant-pagination-next').first();
        await expect(next).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return true;
    }

    async expectRuleRowVisible(ruleName: string) {
        await expect(this.rowByRuleName(ruleName)).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async expectRuleRowAbsent(ruleName: string) {
        await this.searchByRuleName(ruleName);
        await expect(this.rowByRuleName(ruleName)).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
    }

    async getRuleSource(ruleName: string): Promise<string> {
        const cell = await this.cellByColumn(ruleName, '来源');
        return (await cell.innerText()).trim();
    }

    async getRuleExample(ruleName: string): Promise<string> {
        const cell = await this.cellByColumn(ruleName, '示例');
        return (await cell.innerText()).replace(/\s+/g, ' ').trim();
    }

    async isRuleEnabled(ruleName: string): Promise<boolean> {
        return this.isSwitchChecked(await this.rowSwitch(ruleName, 0));
    }

    async expectRuleEnabled(ruleName: string, enabled: boolean) {
        const deadline = Date.now() + ASSERT_TIMEOUT;
        let actual: boolean | undefined;
        while (Date.now() < deadline) {
            await this.searchRuleAndExpectVisible(ruleName);
            actual = await this.isRuleEnabled(ruleName);
            if (actual === enabled) {
                return;
            }
            await this.page.waitForTimeout(SELECT_FIELD_POLL_INTERVAL_MS);
        }
        expect(actual, `数据脱敏规则「${ruleName}」启用状态`).toBe(enabled);
    }

    async isRuleAlertEnabled(ruleName: string): Promise<boolean> {
        return this.isSwitchChecked(await this.rowSwitch(ruleName, 1));
    }

    async setTotalSwitch(enabled: boolean) {
        await this.switchToDataMaskingTab();
        await this.setSwitchChecked(this.totalSwitch(), enabled);
    }

    async setRuleEnabled(ruleName: string, enabled: boolean) {
        await this.searchRuleAndExpectVisible(ruleName);
        await this.setSwitchChecked(await this.rowSwitch(ruleName, 0), enabled);
    }

    async setRuleAlertEnabled(ruleName: string, enabled: boolean) {
        await this.searchRuleAndExpectVisible(ruleName);
        await this.setSwitchChecked(await this.rowSwitch(ruleName, 1), enabled);
    }

    async expectStatePersisted(ruleName: string, states: { total?: boolean; enabled?: boolean; alert?: boolean }) {
        await this.refreshTable();
        if (states.total !== undefined) {
            expect(await this.isSwitchChecked(this.totalSwitch())).toBe(states.total);
        }
        if (states.enabled !== undefined) {
            expect(await this.isRuleEnabled(ruleName)).toBe(states.enabled);
        }
        if (states.alert !== undefined) {
            expect(await this.isRuleAlertEnabled(ruleName)).toBe(states.alert);
        }
    }

    async expectBuiltInRuleProtected(ruleName: string) {
        await this.searchByRuleName(ruleName);
        const row = this.rowByRuleName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        for (const operateName of ['编辑', '删除']) {
            const operation = row.locator('a, button, span').filter({ hasText: operateName }).first();
            if (!(await operation.isVisible().catch(() => false))) {
                continue;
            }
            const className = (await operation.getAttribute('class')) ?? '';
            const ariaDisabled = await operation.getAttribute('aria-disabled');
            const disabled =
                className.includes('disabled') ||
                ariaDisabled === 'true' ||
                (await operation.isDisabled().catch(() => false));
            expect(disabled, `内置规则「${ruleName}」的「${operateName}」操作应不可用`).toBe(true);
        }
    }

    async openAddRuleModal() {
        await this.switchToDataMaskingTab();
        await this.addButton.click({ timeout: ACTION_TIMEOUT });
        await this.expectRuleModalVisible();
    }

    async openEditRuleModal(ruleName: string) {
        await this.searchRuleAndExpectVisible(ruleName);
        await this.clickRowOperation(ruleName, '编辑');
        await this.expectRuleModalVisible();
    }

    async expectRuleModalVisible() {
        await expect(this.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.fieldByLabel('规则名称').locator('input').first()).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
    }

    async closeRuleModal() {
        await this.page.keyboard.press('Escape').catch(() => undefined);
        const closeButton = this.modal.locator('.ant-modal-close').first();
        if (await closeButton.isVisible().catch(() => false)) {
            await closeButton.click({ timeout: ACTION_TIMEOUT, force: true });
        } else {
            await this.page.keyboard.press('Escape');
        }
        await this.confirmIfVisible();
        await this.ensureRuleModalClosed();
    }

    async cancelRuleModal() {
        const cancelButton = this.modal
            .locator('.ant-modal-footer')
            .getByRole('button')
            .filter({ hasText: /取消|取\s*消/ })
            .first();
        if (await cancelButton.isVisible().catch(() => false)) {
            await cancelButton.click({ timeout: ACTION_TIMEOUT, force: true });
            await this.confirmIfVisible();
        } else {
            await this.closeRuleModal();
            return;
        }
        await this.ensureRuleModalClosed();
    }

    async submitRuleForm(options?: { expectSuccess?: boolean }) {
        const submit = this.modal
            .locator('.ant-modal-footer')
            .getByRole('button')
            .filter({ hasText: /确定|确 定|保存/ })
            .last();
        await submit.click({ timeout: ACTION_TIMEOUT });
        if (options?.expectSuccess !== false) {
            try {
                await expect(this.modal).toBeHidden({ timeout: TABLE_LOAD_TIMEOUT });
            } catch {
                const validationTexts = await this.modal
                    .locator('.ant-form-explain, .ant-form-item-explain-error, .ant-form-item-extra, .ant-message-notice-content')
                    .allInnerTexts()
                    .catch(() => []);
                const modalText = await this.modal.innerText().catch(() => '');
                throw new Error(
                    `数据脱敏规则保存后弹窗未关闭。校验信息：${JSON.stringify(validationTexts)}。弹窗文本：${modalText.replace(/\s+/g, ' ').trim()}`
                );
            }
            await this.waitForTableLoaded();
        } else {
            await expect(this.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        }
    }

    async fillRuleForm(form: DataMaskingRuleFormMock) {
        await this.fillFieldByLabel('规则名称', form.ruleName);
        await this.selectOptionByLabel('敏感标签', form.sensitiveLabel);
        await this.chooseRadio(form.algorithmSource);
        if (form.algorithmSource === '选择已有算法') {
            await this.selectOptionByAnyLabel(
                ['已有算法', '默认算法', '脱敏算法', '算法名称', '算法'],
                form.existingAlgorithm
            );
        } else {
            await expect(this.fieldByLabel('算法名称')).toBeVisible({ timeout: ASSERT_TIMEOUT });
            await this.fillNewAlgorithmFields(form);
        }
        await this.fillFieldByLabel('原始数据样例', form.originalSample);
        await this.setFormSwitch('启用状态', form.enable);
        await this.setFormSwitch('告警', form.alert);
    }

    async expectRuleFormValues(form: Partial<DataMaskingRuleFormMock>) {
        if (form.ruleName !== undefined) {
            await expect(this.fieldByLabel('规则名称').locator('input').first()).toHaveValue(
                form.ruleName,
                { timeout: ASSERT_TIMEOUT }
            );
        }
        if (form.sensitiveLabel !== undefined) {
            await expect(this.fieldByLabel('敏感标签')).toContainText(form.sensitiveLabel, {
                timeout: ASSERT_TIMEOUT,
            });
        }
        if (form.originalSample !== undefined) {
            await expect(this.fieldByLabel('原始数据样例')).toContainText(form.originalSample, {
                timeout: ASSERT_TIMEOUT,
            });
        }
    }

    async deleteRuleCancel(ruleName: string) {
        await this.searchRuleAndExpectVisible(ruleName);
        await this.clickRowOperation(ruleName, '删除');
        const confirm = this.page.locator('.ant-modal-confirm').last();
        await expect(confirm).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const cancel = confirm
            .locator('.ant-modal-confirm-btns')
            .getByRole('button')
            .filter({ hasText: /取消|取\s*消/ })
            .first();
        if (await cancel.isVisible().catch(() => false)) {
            await cancel.click({ timeout: ACTION_TIMEOUT });
        } else {
            await this.page.keyboard.press('Escape');
        }
        await expect(confirm).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
        await this.expectRuleRowVisible(ruleName);
    }

    async deleteRuleIfExists(ruleName: string) {
        await this.searchByRuleName(ruleName);
        if (!(await this.rowByRuleName(ruleName).isVisible().catch(() => false))) {
            return;
        }
        await this.searchRuleAndExpectVisible(ruleName);
        await this.clickRowOperation(ruleName, '删除');
        const confirm = this.page.locator('.ant-modal-confirm').last();
        await expect(confirm).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await confirm
            .locator('.ant-modal-confirm-btns')
            .getByRole('button')
            .filter({ hasText: /确定|确 定/ })
            .last()
            .click({ timeout: ACTION_TIMEOUT });
        await this.waitForTableLoaded();
        await this.expectRuleRowAbsent(ruleName);
    }

    async createRuleIfMissing(form: DataMaskingRuleFormMock) {
        await this.searchByRuleName(form.ruleName);
        if (await this.rowByRuleName(form.ruleName).isVisible().catch(() => false)) {
            return;
        }
        await this.openAddRuleModal();
        await this.fillRuleForm(form);
        await this.submitRuleForm();
        await this.searchByRuleName(form.ruleName);
        await this.expectRuleRowVisible(form.ruleName);
    }

    async getBatchOperationItems(): Promise<string[]> {
        await this.batchOperationButton.click({ timeout: ACTION_TIMEOUT });
        const menu = this.page.locator('.ant-dropdown:not(.ant-dropdown-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
        await expect(menu).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const items = menu.locator('.ant-dropdown-menu-item, .ant-select-dropdown-menu-item, .ant-select-item-option');
        const texts = (await items.allInnerTexts())
            .map((text) => text.replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        await this.page.keyboard.press('Escape');
        return texts;
    }

    async selectRules(ruleNames: readonly string[]) {
        for (const ruleName of ruleNames) {
            await this.searchRuleAndExpectVisible(ruleName);
            await this.selectVisibleRules([ruleName]);
        }
    }

    async selectVisibleRules(ruleNames: readonly string[]) {
        for (const ruleName of ruleNames) {
            const row = this.rowByRuleName(ruleName);
            await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
            const checkbox = row.locator('.ant-checkbox-input').first();
            await expect(checkbox).toBeVisible({ timeout: ASSERT_TIMEOUT });
            const checked = await checkbox.isChecked().catch(async () => {
                const wrapperClass = (await row.locator('.ant-checkbox-wrapper, .ant-checkbox').first().getAttribute('class')) ?? '';
                return wrapperClass.includes('checked');
            });
            if (!checked) {
                await checkbox.click({ timeout: ACTION_TIMEOUT });
            }
        }
    }

    async invokeBatchOperation(operation: DataMaskingBatchOperation): Promise<boolean> {
        if (!(await this.clickBatchMenuItem(operation))) {
            return false;
        }
        await this.confirmRequired(`数据脱敏批量操作「${operation}」`);
        await this.expectSuccessMessage(`数据脱敏批量操作「${operation}」`);
        await this.waitForTableLoaded();
        return true;
    }

    async invokeBatchOperationWithoutSelection(operation: DataMaskingBatchOperation): Promise<boolean> {
        if (!(await this.clickBatchMenuItem(operation))) {
            return false;
        }
        const warning = this.page
            .locator('.ant-message-notice-content, .ant-modal-confirm-content')
            .filter({ hasText: /请选择|未选择|勾选|选择数据/ })
            .first();
        await expect(warning).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.closeConfirmIfVisible();
        return true;
    }

    private async clickBatchMenuItem(operation: DataMaskingBatchOperation): Promise<boolean> {
        await this.batchOperationButton.click({ timeout: ACTION_TIMEOUT });
        const menu = this.page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').last();
        await expect(menu).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const item = menu
            .locator('.ant-dropdown-menu-item, .ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: operation })
            .first();
        if (!(await item.isVisible().catch(() => false))) {
            await this.page.keyboard.press('Escape');
            return false;
        }
        await item.click({ timeout: ACTION_TIMEOUT });
        return true;
    }

    async openSensitiveLabelSettings() {
        await this.sensitiveLabelSettingsButton.click({ timeout: ACTION_TIMEOUT });
        await expect(this.page.locator('body')).toContainText('敏感标签', {
            timeout: TABLE_LOAD_TIMEOUT,
        });
    }

    private searchInput(): Locator {
        return this.activePane.locator('.ant-input-search input, input[placeholder*="请输入"]').first();
    }

    private async searchRuleAndExpectVisible(ruleName: string) {
        const input = this.searchInput();
        await input.fill(ruleName, { timeout: ACTION_TIMEOUT });
        await input.press('Enter');

        let latestRows: string[] = [];
        await expect
            .poll(
                async () => {
                    if (await this.rowByRuleName(ruleName).isVisible().catch(() => false)) {
                        return true;
                    }
                    latestRows = await this.visibleRuleRowTexts();
                    if ((await input.inputValue().catch(() => '')) !== ruleName) {
                        await input.fill(ruleName, { timeout: ACTION_TIMEOUT }).catch(() => undefined);
                    }
                    await input.press('Enter').catch(() => undefined);
                    return false;
                },
                {
                    timeout: ASSERT_TIMEOUT,
                    intervals: [250, 500, 1_000],
                    message: `数据脱敏规则搜索结果未出现「${ruleName}」`,
                }
            )
            .toBe(true)
            .catch(async () => {
                const searchValue = await input.inputValue().catch(() => '');
                throw new Error(
                    `数据脱敏规则搜索结果未出现「${ruleName}」。当前搜索值：「${searchValue}」，当前可见行：${JSON.stringify(latestRows)}`
                );
            });
    }

    private async visibleRuleRowTexts(): Promise<string[]> {
        return (await this.tableBody.locator('tr.ant-table-row').allInnerTexts().catch(() => []))
            .map((text) => text.replace(/\s+/g, ' ').trim())
            .filter(Boolean);
    }

    private totalSwitch(): Locator {
        return this.activePane.locator('.ant-switch').first();
    }

    private rowByRuleName(ruleName: string): Locator {
        return this.tableBody
            .locator('tr.ant-table-row')
            .filter({ hasText: ruleName })
            .first();
    }

    private fixedRightRows(): Locator {
        return this.activePane.locator('.ant-table-fixed-right .ant-table-tbody tr.ant-table-row');
    }

    private async headerTexts(): Promise<string[]> {
        return (await this.tableHead.locator('th').allInnerTexts()).map((text) =>
            text.replace(/\s+/g, ' ').trim()
        );
    }

    private async columnIndex(columnName: string): Promise<number> {
        const headers = await this.headerTexts();
        const index = headers.findIndex((text) => text === columnName || text.includes(columnName));
        if (index < 0) {
            throw new Error(`数据脱敏表格未找到列「${columnName}」，当前表头：${JSON.stringify(headers)}`);
        }
        return index;
    }

    private async cellByColumn(ruleName: string, columnName: string): Promise<Locator> {
        const row = this.rowByRuleName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return row.locator('td').nth(await this.columnIndex(columnName));
    }

    private async rowSwitch(ruleName: string, switchIndex: 0 | 1): Promise<Locator> {
        const row = this.rowByRuleName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const switchControl = row.locator('.ant-switch').nth(switchIndex);
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return switchControl;
    }

    private async isSwitchChecked(switchControl: Locator): Promise<boolean> {
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return switchControl.evaluate((el) => el.classList.contains('ant-switch-checked'));
    }

    private async setSwitchChecked(switchControl: Locator, enabled: boolean) {
        await switchControl.scrollIntoViewIfNeeded();
        const checked = await this.isSwitchChecked(switchControl);
        if (checked === enabled) {
            return;
        }
        await switchControl.click({ timeout: ACTION_TIMEOUT });
        await expect(switchControl).toHaveClass(
            enabled ? /ant-switch-checked/ : /^(?!.*ant-switch-checked).*$/,
            { timeout: ASSERT_TIMEOUT }
        );
        await this.page.waitForTimeout(SETTINGS_APPLY_DELAY_MS);
    }

    private fieldByLabel(label: string): Locator {
        const exactLabel = new RegExp(`^\\s*${this.escapeRegExp(label)}\\s*$`);
        return this.modal
            .locator('.ant-form-item:visible')
            .filter({
                has: this.page
                    .locator('.ant-form-item-label label')
                    .filter({ hasText: exactLabel }),
            })
            .first();
    }

    private async fillFieldByLabel(label: string, value: string) {
        const field = this.fieldByLabel(label);
        await expect(field).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const input = field.locator('input:visible, textarea:visible').last();
        await expect(input).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await input.fill(value, { timeout: ACTION_TIMEOUT });
    }

    private async selectOptionByLabel(
        label: string,
        optionText?: string | readonly string[],
        opts?: { optional?: boolean }
    ) {
        const selectField = await this.resolveSelectField([label], { optional: opts?.optional });
        if (!selectField) return false;
        await this.selectFieldOptions(selectField.label, selectField.field, optionText);
        return true;
    }

    private async selectFieldOptions(
        label: string,
        field: Locator,
        optionText?: string | readonly string[]
    ) {
        const selects = this.enabledSelects(field);
        const selectCount = await selects.count();
        const optionPath = this.optionTextPath(optionText);
        for (let i = 0; i < selectCount; i++) {
            const select = selects.nth(i);
            const targetText = optionPath[i] ?? (optionPath.length === 1 ? optionPath[0] : undefined);
            const selectedText = await this.selectSelectedText(select);
            const hasRealSelection = Boolean(selectedText && !selectedText.includes('请选择'));
            if (!hasRealSelection || (targetText && !selectedText.includes(targetText))) {
                await this.selectDropdownOption(label, select, targetText);
            }
        }
    }

    private async selectDropdownOption(label: string, select: Locator, optionText?: string) {
        const deadline = Date.now() + ACTION_TIMEOUT;
        let lastOptions: string[] = [];
        let lastOpenError: unknown;

        while (Date.now() < deadline) {
            await this.closeVisibleSelectDropdowns();
            const trigger = await this.selectTrigger(select);
            await trigger
                .click({ timeout: Math.max(1, Math.min(500, deadline - Date.now())), force: true })
                .catch((error) => {
                    lastOpenError = error;
                });

            const dropdown = this.visibleSelectDropdowns().last();
            const dropdownVisible = await dropdown
                .isVisible({ timeout: Math.max(1, Math.min(500, deadline - Date.now())) })
                .catch((error) => {
                    lastOpenError = error;
                    return false;
                });
            if (!dropdownVisible) {
                continue;
            }
            const searchInput = select.locator('input').first();
            if (optionText && (await searchInput.isVisible().catch(() => false))) {
                await searchInput.fill(optionText, {
                    timeout: Math.max(1, Math.min(500, deadline - Date.now())),
                });
            }

            const matched = await this.waitForDropdownOption(
                dropdown,
                optionText,
                Math.max(1, Math.min(1_000, deadline - Date.now()))
            );
            if (matched) {
                await matched.click({ timeout: Math.max(1, deadline - Date.now()) });
                await this.closeVisibleSelectDropdowns();
                return;
            }

            const optionItems = this.dropdownOptions(dropdown);
            lastOptions = await this.dropdownOptionTexts(optionItems);
            await this.closeVisibleSelectDropdowns();
            if (lastOptions.length > 0 && !lastOptions.some((text) => text.includes('暂无数据'))) {
                break;
            }
        }

        throw new Error(
            `数据脱敏规则表单字段「${label}」未找到选项「${optionText ?? '首个可用项'}」，当前可用选项：${JSON.stringify(lastOptions)}。最后打开错误：${lastOpenError instanceof Error ? lastOpenError.message : String(lastOpenError ?? '')}`
        );
    }

    private async selectTrigger(select: Locator): Promise<Locator> {
        const trigger = select.locator('.ant-select-selection, .ant-select-selector').first();
        if (await trigger.isVisible().catch(() => false)) {
            return trigger;
        }
        return select;
    }

    private optionTextPath(optionText?: string | readonly string[]): string[] {
        if (!optionText) {
            return [];
        }
        if (typeof optionText !== 'string') {
            return optionText.map((text) => text.trim()).filter(Boolean);
        }
        return optionText
            .split(/\s*(?:->|→|>|\/|,|，)\s*/)
            .map((text) => text.trim())
            .filter(Boolean);
    }

    private async selectSelectedText(select: Locator): Promise<string> {
        const texts = await select
            .locator('.ant-select-selection-selected-value, .ant-select-selection-item')
            .allInnerTexts()
            .catch(() => []);
        return texts
            .map((text) => text.replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .join(' / ');
    }

    private async dropdownOptionTexts(optionsLocator: Locator): Promise<string[]> {
        return (await optionsLocator.allInnerTexts().catch(() => []))
            .map((text) => text.replace(/\s+/g, ' ').trim())
            .filter(Boolean);
    }

    private visibleSelectDropdowns(): Locator {
        return this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
    }

    private dropdownOptions(dropdown: Locator): Locator {
        return dropdown.locator(
            '.ant-select-dropdown-menu-item:not(.ant-select-dropdown-menu-item-disabled):not([aria-disabled="true"]), .ant-select-item-option:not(.ant-select-item-option-disabled):not([aria-disabled="true"]), [role="option"]:not([aria-disabled="true"])'
        );
    }

    private async waitForDropdownOption(
        dropdown: Locator,
        optionText: string | undefined,
        timeoutMs: number
    ): Promise<Locator | undefined> {
        let matched: Locator | undefined;
        await expect
            .poll(
                async () => {
                    const optionItems = this.dropdownOptions(dropdown);
                    const option = optionText
                        ? optionItems.filter({ hasText: optionText }).first()
                        : optionItems.first();
                    if (await option.isVisible().catch(() => false)) {
                        matched = option;
                        return true;
                    }
                    return false;
                },
                { timeout: timeoutMs }
            )
            .toBe(true)
            .catch(() => undefined);
        return matched;
    }

    private async closeVisibleSelectDropdowns() {
        for (let attempt = 0; attempt < 3; attempt++) {
            if ((await this.visibleSelectDropdowns().count()) === 0) {
                return;
            }
            await this.modal.locator('.ant-modal-title').first().click({
                timeout: ACTION_TIMEOUT,
                force: true,
            });
            await expect
                .poll(async () => this.visibleSelectDropdowns().count(), {
                    timeout: DROPDOWN_CLOSE_TIMEOUT,
                })
                .toBe(0)
                .catch(() => undefined);
        }
    }

    private async selectOptionByAnyLabel(
        labels: readonly string[],
        optionText?: string | readonly string[],
        options?: { optional?: boolean }
    ) {
        const selectField = await this.resolveSelectField(labels, { optional: options?.optional });
        if (!selectField) return false;
        await this.selectFieldOptions(selectField.label, selectField.field, optionText);
        return true;
    }

    private async resolveSelectField(
        labels: readonly string[],
        options?: { optional?: boolean }
    ): Promise<{ label: string; field: Locator } | undefined> {
        const timeout = options?.optional ? SELECT_FIELD_POLL_INTERVAL_MS : ASSERT_TIMEOUT;
        const deadline = Date.now() + timeout;
        do {
            for (const label of labels) {
                const field = this.fieldByLabel(label);
                if (!(await field.isVisible().catch(() => false))) continue;
                if ((await this.enabledSelects(field).count()) > 0) {
                    return { label, field };
                }
            }
            await this.page.waitForTimeout(SELECT_FIELD_POLL_INTERVAL_MS);
        } while (Date.now() < deadline);

        if (options?.optional) return undefined;
        await this.throwMissingSelectField(labels);
    }

    private enabledSelects(field: Locator): Locator {
        return field.locator('.ant-select:not(.ant-select-disabled)');
    }

    private async throwMissingSelectField(labels: readonly string[]): Promise<never> {
        const visibleLabels = await this.modal
            .locator('.ant-form-item:visible .ant-form-item-label')
            .allInnerTexts()
            .catch(() => []);
        const modalText = (await this.modal.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        throw new Error(
            `未找到任一可选择字段：${labels.join(' / ')}。当前可见字段：${JSON.stringify(visibleLabels)}。弹窗文本：${modalText}`
        );
    }

    private escapeRegExp(text: string): string {
        return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    private async chooseRadio(label: string) {
        const radio = this.modal.locator('.ant-radio-wrapper:visible').filter({ hasText: label }).first();
        if (!(await radio.isVisible().catch(() => false))) {
            const radioTexts = await this.modal
                .locator('.ant-radio-wrapper:visible')
                .allInnerTexts()
                .catch(() => []);
            const modalText = (await this.modal.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
            throw new Error(
                `数据脱敏规则弹窗未找到算法来源「${label}」。当前单选项：${JSON.stringify(radioTexts)}。弹窗文本：${modalText}`
            );
        }
        await radio.click({ timeout: ACTION_TIMEOUT, force: true });
        await expect(radio.locator('.ant-radio')).toHaveClass(/ant-radio-checked/, {
            timeout: ASSERT_TIMEOUT,
        });
    }

    private async setFormSwitch(label: string, enabled: boolean) {
        const field = this.fieldByLabel(label);
        const switchControl = field.locator('.ant-switch').first();
        if (!(await switchControl.isVisible().catch(() => false))) {
            return;
        }
        await this.setSwitchChecked(switchControl, enabled);
    }

    private async fillNewAlgorithmFields(form: DataMaskingRuleFormMock) {
        await this.fillFieldByLabel('算法名称', `${form.ruleName}_algo`);

        const maskRuleField = this.fieldByLabel('遮蔽规则');
        if (await maskRuleField.isVisible().catch(() => false)) {
            const numberInputs = maskRuleField.locator('.ant-input-number-input');
            await expect(numberInputs.nth(0)).toBeVisible({ timeout: ASSERT_TIMEOUT });
            await expect(numberInputs.nth(1)).toBeVisible({ timeout: ASSERT_TIMEOUT });
            await numberInputs.nth(0).fill('3', { timeout: ACTION_TIMEOUT });
            await numberInputs.nth(1).fill('4', { timeout: ACTION_TIMEOUT });
        }

        await this.selectOptionByLabel('遮蔽字符');

        const remarkField = this.fieldByLabel('备注');
        if (await remarkField.isVisible().catch(() => false)) {
            await this.fillFieldByLabel('备注', `自动化新增算法 ${form.ruleName}`);
        }
    }

    private async clickRowOperation(ruleName: string, operation: string) {
        const row = this.rowByRuleName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const link =
            (await this.visibleRowOperation(row, operation)) ??
            (await this.visibleFixedRightOperation(row, operation));
        if (!link) {
            const rowText = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
            const rowKey = await row.getAttribute('data-row-key').catch(() => null);
            const fixedRightRowCount = await this.fixedRightRows().count().catch(() => 0);
            throw new Error(
                `数据脱敏规则「${ruleName}」未找到可见操作「${operation}」。主表格行文本：${rowText}，行 key：${rowKey ?? ''}，固定右列行数：${fixedRightRowCount}`
            );
        }
        await link.click({ timeout: ACTION_TIMEOUT });
    }

    private async visibleRowOperation(row: Locator, operation: string): Promise<Locator | undefined> {
        const operations = row.locator('a, button:not([disabled])').filter({ hasText: operation });
        const count = await operations.count();
        for (let i = 0; i < count; i++) {
            const operationLink = operations.nth(i);
            if (await operationLink.isVisible().catch(() => false)) {
                return operationLink;
            }
        }
        return undefined;
    }

    private async visibleFixedRightOperation(row: Locator, operation: string): Promise<Locator | undefined> {
        const rowKey = await row.getAttribute('data-row-key').catch(() => null);
        if (!rowKey) {
            return undefined;
        }
        const fixedRow = this.activePane
            .locator(`.ant-table-fixed-right .ant-table-tbody tr.ant-table-row[data-row-key=${JSON.stringify(rowKey)}]`)
            .first();
        return this.visibleRowOperation(fixedRow, operation);
    }

    private async confirmIfVisible() {
        const confirm = this.page.locator('.ant-modal-confirm').last();
        if (!(await confirm.isVisible().catch(() => false))) {
            return;
        }
        await confirm
            .locator('.ant-modal-confirm-btns')
            .getByRole('button')
            .filter({ hasText: /确定|确 定/ })
            .last()
            .click({ timeout: ACTION_TIMEOUT, force: true });
    }

    private async confirmRequired(context: string) {
        const confirm = this.page.locator('.ant-modal-confirm').last();
        await expect(confirm, `${context}未弹出确认框`).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await confirm
            .locator('.ant-modal-confirm-btns')
            .getByRole('button')
            .filter({ hasText: /确定|确 定/ })
            .last()
            .click({ timeout: ACTION_TIMEOUT, force: true });
    }

    private async expectSuccessMessage(context: string) {
        const message = this.page
            .locator('.ant-message-notice-content')
            .filter({ hasText: /成功|success/i })
            .last();
        await expect(message, `${context}未出现成功提示`).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    private async ensureRuleModalClosed() {
        if (await this.modal.isVisible().catch(() => false)) {
            const fallbackCancel = this.modal
                .locator('.ant-modal-footer')
                .getByRole('button')
                .filter({ hasText: /取消|取\s*消|关闭/ })
                .first();
            if (await fallbackCancel.isVisible().catch(() => false)) {
                await fallbackCancel.click({ timeout: ACTION_TIMEOUT, force: true }).catch(() => undefined);
                await this.confirmIfVisible();
            }
        }

        if (await this.modal.isVisible().catch(() => false)) {
            await this.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
            await this.switchToDataMaskingTab().catch(() => undefined);
        }

        await expect(this.modal).toBeHidden({ timeout: ASSERT_TIMEOUT });
    }

    private async closeConfirmIfVisible() {
        const confirm = this.page.locator('.ant-modal-confirm').last();
        if (!(await confirm.isVisible().catch(() => false))) {
            return;
        }
        const cancel = confirm
            .locator('.ant-modal-confirm-btns')
            .getByRole('button')
            .filter({ hasText: /取消|关闭|知道|确定|确 定/ })
            .first();
        if (await cancel.isVisible().catch(() => false)) {
            await cancel.click({ timeout: ACTION_TIMEOUT });
        } else {
            await this.page.keyboard.press('Escape');
        }
    }
}
