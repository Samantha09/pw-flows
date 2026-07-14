import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import {
    dataMaskingMocks,
    type CoreDataLabelFormMock,
    type SensitiveLabelFormMock,
} from '../../../data/data-masking.mock';

const ASSERT_TIMEOUT = 5_000;
const ACTION_TIMEOUT = 5_000;
const TABLE_LOAD_TIMEOUT = 5_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;

export type SensitiveLabelTab = '敏感标签' | '重要/核心数据标签';

/** 数据脱敏 - 敏感标签设置独立页面 */
export class SensitiveLabelSettingsPage {
    readonly pageRoot: Locator;
    readonly activePane: Locator;
    readonly tableBox: Locator;
    readonly dataTable: Locator;
    readonly tableHead: Locator;
    readonly tableBody: Locator;
    readonly addButton: Locator;
    readonly modal: Locator;

    constructor(private readonly page: Page) {
        this.pageRoot = page.locator('body');
        this.activePane = page.locator('.ant-tabs-tabpane-active').first();
        this.tableBox = this.activePane.locator('.table-box').first();
        this.dataTable = this.activePane.locator('.ant-table').first();
        this.tableHead = this.dataTable.locator('.ant-table-thead');
        this.tableBody = this.dataTable.locator('.ant-table-tbody');
        this.addButton = this.activePane.getByRole('button', { name: /添加|新增/ }).first();
        this.modal = page.locator('.ant-modal-content:visible').filter({ hasText: /标签名称|数据分类/ }).last();
    }

    async expectLoaded() {
        await expect(this.pageRoot.getByText('敏感标签', { exact: true }).first()).toBeVisible({
            timeout: TABLE_LOAD_TIMEOUT,
        });
        await expect(this.tab(dataMaskingMocks.tabs.sensitiveLabel)).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await expect(this.tab(dataMaskingMocks.tabs.coreDataLabel)).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await expect(this.dataTable).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    }

    async switchToTab(tabName: SensitiveLabelTab) {
        const tab = this.tab(tabName);
        await expect(tab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const active =
            (await tab.getAttribute('aria-selected')) === 'true' ||
            ((await tab.getAttribute('class')) ?? '').includes('ant-tabs-tab-active');
        if (!active) {
            await tab.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(this.page.locator('.ant-tabs-tab-active').filter({ hasText: tabName })).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await this.waitForTableLoaded();
    }

    async expectTableColumns(columns: readonly string[]) {
        const headers = (await this.tableHead.locator('th').allInnerTexts()).map((text) =>
            text.replace(/\s+/g, ' ').trim()
        );
        for (const column of columns) {
            expect(
                headers.some((header) => header === column || header.includes(column)),
                `敏感标签表格应包含表头「${column}」，当前表头：${JSON.stringify(headers)}`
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

    async searchByLabelName(labelName: string) {
        const input = this.searchInput();
        await input.fill(labelName, { timeout: ACTION_TIMEOUT });
        await input.press('Enter');
        await this.waitForTableLoaded();
    }

    async clearSearch() {
        const input = this.searchInput();
        await input.fill('', { timeout: ACTION_TIMEOUT });
        await input.press('Enter');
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
                { timeout: ASSERT_TIMEOUT, message: '敏感标签列表未展示空结果' }
            )
            .toBe(true);
    }

    async assertPaginationOrAnnotate(testInfo: TestInfo, tabName: SensitiveLabelTab) {
        const pagination = this.activePane.locator('.ant-pagination').first();
        if (await pagination.isVisible().catch(() => false)) {
            await expect(pagination.locator('.ant-pagination-next').first()).toBeVisible({
                timeout: ASSERT_TIMEOUT,
            });
            return true;
        }
        testInfo.annotations.push({
            type: `${tabName}分页前置条件`,
            description: `当前「${tabName}」列表未展示分页控件，已跳过分页交互断言。`,
        });
        return false;
    }

    async expectBuiltInRowsProtected() {
        const builtInRows = this.tableBody
            .locator('tr.ant-table-row')
            .filter({ hasText: dataMaskingMocks.sourceBuiltIn });
        const count = await builtInRows.count();
        if (count === 0) {
            return;
        }

        const row = builtInRows.first();
        for (const operateName of ['编辑', '删除']) {
            const operation = row.locator('a, button, span').filter({ hasText: operateName }).first();
            if (!(await operation.isVisible().catch(() => false))) {
                continue;
            }
            const className = (await operation.getAttribute('class')) ?? '';
            const disabled =
                className.includes('disabled') ||
                (await operation.isDisabled().catch(() => false)) ||
                (await operation.getAttribute('aria-disabled')) === 'true';
            expect(disabled, `内置标签的「${operateName}」操作应不可用`).toBe(true);
        }
    }

    async openAddModal() {
        await this.addButton.click({ timeout: ACTION_TIMEOUT });
        await this.expectModalVisible();
    }

    async openEditModal(labelName: string) {
        await this.searchByLabelName(labelName);
        await this.clickRowOperation(labelName, '编辑');
        await this.expectModalVisible();
    }

    async expectModalVisible() {
        await expect(this.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.fieldByLabel('标签名称')).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async cancelModal() {
        await this.closeVisibleSelectDropdowns();
        await this.clickFooterButton(/取消|取\s*消/, '取消');
        await this.confirmIfVisible();
        await this.expectModalClosed();
    }

    async closeModal() {
        await this.closeVisibleSelectDropdowns();
        await this.modal.locator('.ant-modal-close').first().click({
            timeout: ACTION_TIMEOUT,
            force: true,
        });
        await this.confirmIfVisible();
        await this.expectModalClosed();
    }

    async submitModal(options?: { expectSuccess?: boolean }) {
        await this.closeVisibleSelectDropdowns();
        await this.clickFooterButton(/确定|确 定|保存/, '确定');
        if (options?.expectSuccess !== false) {
            await this.expectModalClosed();
            await this.waitForTableLoaded();
        } else {
            await expect(this.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        }
    }

    async fillSensitiveLabelForm(form: SensitiveLabelFormMock) {
        await this.fillField('标签名称', form.labelName);
        await this.fillField('描述', form.description, { optional: true });
        await this.selectField('数据分类', form.dataCategory);
        await this.selectField('敏感等级', form.sensitiveLevel, { optional: true });
        await this.selectField('识别位置', form.recognitionPosition, { optional: true });
        await this.selectField('规则类型', form.ruleType, { optional: true });
        await this.fillField('规则内容', form.ruleContent);
        await this.fillField('KEY识别', form.keyRecognition, { optional: true });
        await this.fillField('例外VALUE', form.exceptionValue, { optional: true });
        await this.fillField('指定VALUE', form.specifiedValue, { optional: true });
    }

    async fillCoreDataLabelForm(form: CoreDataLabelFormMock) {
        await this.fillField('标签名称', form.labelName);
        await this.selectField('数据分类', form.dataCategory);
        await this.selectRadioField('检测对象', form.detectionObject, { optional: true });
        await this.fillJudgmentCondition(form.judgmentBasis);
        await this.fillExceptionCondition(form.exceptionCondition);
    }

    async expectSensitiveLabelFormValues(form: Partial<SensitiveLabelFormMock>) {
        if (form.labelName !== undefined) {
            await expect(this.fieldByLabel('标签名称').locator('input').first()).toHaveValue(
                form.labelName,
                { timeout: ASSERT_TIMEOUT }
            );
        }
        if (form.description !== undefined && (await this.fieldByLabel('描述').isVisible().catch(() => false))) {
            await this.expectFieldValueOrText('描述', form.description);
        }
        if (form.ruleContent !== undefined && (await this.fieldByLabel('规则内容').isVisible().catch(() => false))) {
            await this.expectFieldValueOrText('规则内容', form.ruleContent);
        }
        if (form.exceptionValue !== undefined && (await this.fieldByLabel('例外VALUE').isVisible().catch(() => false))) {
            await this.expectFieldValueOrText('例外VALUE', form.exceptionValue);
        }
        if (form.specifiedValue !== undefined && (await this.fieldByLabel('指定VALUE').isVisible().catch(() => false))) {
            await this.expectFieldValueOrText('指定VALUE', form.specifiedValue);
        }
    }

    async expectCoreDataLabelFormValues(form: Partial<CoreDataLabelFormMock>) {
        if (form.labelName !== undefined) {
            await expect(this.fieldByLabel('标签名称').locator('input').first()).toHaveValue(
                form.labelName,
                { timeout: ASSERT_TIMEOUT }
            );
        }
        if (form.judgmentBasis !== undefined && (await this.fieldByLabel('判定依据').isVisible().catch(() => false))) {
            await this.expectConditionInputValue('判定依据', form.judgmentBasis);
        }
    }

    async createSensitiveLabelIfMissing(form: SensitiveLabelFormMock) {
        await this.switchToTab(dataMaskingMocks.tabs.sensitiveLabel);
        await this.searchByLabelName(form.labelName);
        if (await this.rowByLabelName(form.labelName).isVisible().catch(() => false)) {
            return;
        }
        await this.openAddModal();
        await this.fillSensitiveLabelForm(form);
        await this.submitModal();
        await this.searchByLabelName(form.labelName);
        await this.expectLabelRowVisible(form.labelName);
    }

    async createCoreDataLabelIfMissing(form: CoreDataLabelFormMock) {
        await this.switchToTab(dataMaskingMocks.tabs.coreDataLabel);
        await this.searchByLabelName(form.labelName);
        if (await this.rowByLabelName(form.labelName).isVisible().catch(() => false)) {
            return;
        }
        await this.openAddModal();
        await this.fillCoreDataLabelForm(form);
        await this.submitModal();
        await this.searchByLabelName(form.labelName);
        await this.expectLabelRowVisible(form.labelName);
    }

    async expectLabelRowVisible(labelName: string) {
        await expect(this.rowByLabelName(labelName)).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async expectLabelRowAbsent(labelName: string) {
        await this.searchByLabelName(labelName);
        await expect(this.rowByLabelName(labelName)).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
    }

    async deleteLabelCancel(labelName: string) {
        await this.searchByLabelName(labelName);
        await this.clickRowOperation(labelName, '删除');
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
        await this.expectLabelRowVisible(labelName);
    }

    async deleteLabelIfExists(labelName: string): Promise<'deleted' | 'blocked' | 'missing'> {
        await this.searchByLabelName(labelName);
        if (!(await this.rowByLabelName(labelName).isVisible().catch(() => false))) {
            return 'missing';
        }
        await this.clickRowOperation(labelName, '删除');
        const confirm = this.page.locator('.ant-modal-confirm').last();
        await expect(confirm).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await confirm
            .locator('.ant-modal-confirm-btns')
            .getByRole('button')
            .filter({ hasText: /确定|确 定/ })
            .last()
            .click({ timeout: ACTION_TIMEOUT });
        await expect(confirm).toBeHidden({ timeout: ASSERT_TIMEOUT }).catch(() => undefined);
        const outcome = await this.waitForDeleteOutcome(labelName);
        if (outcome === 'blocked') {
            return 'blocked';
        }
        await this.searchByLabelName(labelName);
        const stillExists = await this.rowByLabelName(labelName).isVisible().catch(() => false);
        if (stillExists) {
            return 'blocked';
        }
        return 'deleted';
    }

    async goBackToDataMaskingPage() {
        const back = this.page
            .locator('button, a, .anticon')
            .filter({ hasText: /返回|策略模板详情|数据脱敏/ })
            .first();
        if (await back.isVisible().catch(() => false)) {
            await back.click({ timeout: ACTION_TIMEOUT });
        } else {
            await this.page.goBack({ waitUntil: 'domcontentloaded' });
        }
        await expect(this.page.locator('body')).toContainText('数据脱敏', {
            timeout: TABLE_LOAD_TIMEOUT,
        });
    }

    private tab(tabName: SensitiveLabelTab): Locator {
        return this.page.locator('.ant-tabs-tab, [role="tab"]').filter({ hasText: tabName }).first();
    }

    private async expectModalClosed() {
        await expect
            .poll(async () => this.visibleFormModals().count(), {
                timeout: ASSERT_TIMEOUT,
                message: '敏感标签设置弹窗应关闭',
            })
            .toBe(0);
    }

    private visibleFormModals(): Locator {
        return this.page
            .locator('.ant-modal-content:visible')
            .filter({ hasText: /标签名称|数据分类/ });
    }

    private footerButton(name: RegExp): Locator {
        return this.modal
            .locator('.ant-modal-footer')
            .getByRole('button')
            .filter({ hasText: name })
            .last();
    }

    private async clickFooterButton(name: RegExp, actionName: string) {
        const button = this.footerButton(name);
        if (!(await button.isVisible().catch(() => false))) {
            const buttonsText = await this.modal
                .locator('.ant-modal-footer button')
                .allInnerTexts()
                .catch(() => []);
            const modalText = (await this.modal.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
            throw new Error(
                `敏感标签设置弹窗未找到「${actionName}」按钮。footer按钮：${JSON.stringify(buttonsText)}。弹窗文本：${modalText}`
            );
        }
        await button.click({ timeout: ACTION_TIMEOUT, force: true });
    }

    private searchInput(): Locator {
        return this.activePane.locator('.ant-input-search input, input[placeholder*="请输入"]').first();
    }

    private rowByLabelName(labelName: string): Locator {
        return this.tableBody
            .locator('tr.ant-table-row')
            .filter({ hasText: labelName })
            .first();
    }

    private fixedRightRows(): Locator {
        return this.activePane.locator('.ant-table-fixed-right .ant-table-tbody tr.ant-table-row');
    }

    private fieldByLabel(label: string): Locator {
        const exactLabel = this.labelTextPattern(label);
        return this.modal
            .locator('.ant-form-item:visible')
            .filter({
                has: this.page
                    .locator('.ant-form-item-label, .ant-form-item-label label')
                    .filter({ hasText: exactLabel }),
            })
            .first();
    }

    private async fillField(label: string, value: string, options?: { optional?: boolean }) {
        const field = await this.formField(label, options);
        if (!field) return;
        await this.fillCurrentInput(field, label, value);
    }

    private async selectRadioField(label: string, optionText: string, options?: { optional?: boolean }) {
        const field = await this.formField(label, options);
        if (!field) return;
        const option = field
            .locator('.ant-radio-wrapper, label')
            .filter({ hasText: optionText })
            .first();
        await expect(option).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await option.click({ timeout: ACTION_TIMEOUT });
    }

    private async fillJudgmentCondition(value: string) {
        const row = await this.ensureConditionRow('判定依据');
        await this.selectConditionRowOption(row, 0, '文件名');
        await this.selectConditionRowOption(row, 1, '包含');
        await this.fillConditionRowInput(row, value);
    }

    private async fillExceptionCondition(value: string) {
        const row = await this.ensureConditionRow('例外条件');
        await this.selectConditionRowOption(row, 0, '文件名匹配正则');
        await this.fillConditionRowInput(row, value);
    }

    private async ensureConditionRow(label: string): Promise<Locator> {
        const field = this.fieldByLabel(label);
        await expect(field).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const rows = field.locator('.condition-box > .ant-row');
        if ((await rows.count()) === 0) {
            const addButton = field.locator('.condition-box .add-btn').filter({ hasText: '添加' }).first();
            await expect(addButton).toBeVisible({ timeout: ASSERT_TIMEOUT });
            await addButton.click({ timeout: ACTION_TIMEOUT });
            await expect(rows.first()).toBeVisible({ timeout: ASSERT_TIMEOUT });
        }
        return rows.first();
    }

    private async selectConditionRowOption(row: Locator, selectIndex: number, optionText: string) {
        const selectControl = row
            .locator('.ant-select-selection, .ant-select-selector')
            .nth(selectIndex);
        await expect(selectControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        if ((await selectControl.innerText().catch(() => '')).includes(optionText)) {
            return;
        }
        await this.selectControlOption(selectControl, optionText);
        await expect(selectControl).toContainText(optionText, { timeout: ASSERT_TIMEOUT });
    }

    private async fillConditionRowInput(row: Locator, value: string) {
        const input = row.locator('input, textarea').last();
        await expect(input).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await input.fill(value, { timeout: ACTION_TIMEOUT });
        await expect(input).toHaveValue(value, { timeout: ASSERT_TIMEOUT });
    }

    private async expectConditionInputValue(label: string, value: string) {
        const row = await this.ensureConditionRow(label);
        const input = row.locator('input, textarea').last();
        await expect(input).toHaveValue(value, { timeout: ASSERT_TIMEOUT });
    }

    private async expectFieldValueOrText(label: string, value: string) {
        await this.expectInputValue(label, value);
    }

    private async selectField(label: string, optionText: string, options?: { optional?: boolean }) {
        const field = await this.formField(label, options);
        if (!field) return;
        const selectControl = field
            .locator('.ant-select-selection, .ant-select-selector')
            .first();
        await expect(selectControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.selectControlOption(selectControl, optionText);
        await this.expectFieldContains(label, optionText);
    }

    private async formField(label: string, options?: { optional?: boolean }): Promise<Locator | undefined> {
        const field = this.fieldByLabel(label);
        if (await field.isVisible().catch(() => false)) {
            return field;
        }
        if (options?.optional) {
            return undefined;
        }
        await expect(field).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return field;
    }

    private inputByLabel(field: Locator): Locator {
        return field.locator('input:visible, textarea:visible').last();
    }

    private async fillCurrentInput(field: Locator, label: string, value: string) {
        const deadline = Date.now() + ACTION_TIMEOUT;
        let lastState = '未开始';
        while (Date.now() < deadline) {
            const input = this.inputByLabel(field);
            if (!(await input.isVisible().catch(() => false))) {
                lastState = '未找到可见输入控件';
                await this.page.waitForTimeout(100);
                continue;
            }

            const handle = await input.elementHandle();
            if (!handle) {
                lastState = '输入控件已被重渲染';
                await this.page.waitForTimeout(100);
                continue;
            }
            const timeout = Math.max(1, Math.min(500, deadline - Date.now()));
            const fillError = await handle.fill(value, { timeout }).then(
                () => undefined,
                (error) => error
            );
            const currentValue = await handle
                .evaluate((element) =>
                    element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
                        ? element.value
                        : undefined
                )
                .catch(() => undefined);
            await handle.dispose().catch(() => undefined);
            if (currentValue === value) {
                return;
            }
            lastState = fillError
                ? `fill失败：${fillError instanceof Error ? fillError.message : String(fillError)}`
                : `当前值：${currentValue ?? '<无法读取>'}`;
            await this.page.waitForTimeout(100);
        }

        throw new Error(
            `敏感标签设置表单字段「${label}」未填入「${value}」。最后状态：${lastState}`
        );
    }

    private async expectInputValue(label: string, value: string) {
        await expect
            .poll(
                async () => {
                    const field = this.fieldByLabel(label);
                    const input = this.inputByLabel(field);
                    return input.inputValue().catch(() => undefined);
                },
                {
                    timeout: ASSERT_TIMEOUT,
                    message: `敏感标签设置表单字段「${label}」未回填为「${value}」`,
                }
            )
            .toBe(value);
    }

    private async expectFieldContains(label: string, text: string) {
        await expect
            .poll(
                async () => {
                    const field = this.fieldByLabel(label);
                    return field.innerText().catch(() => '');
                },
                {
                    timeout: ASSERT_TIMEOUT,
                    message: `敏感标签设置表单字段「${label}」未展示「${text}」`,
                }
            )
            .toContain(text);
    }

    private labelTextPattern(label: string): RegExp {
        return new RegExp(`^\\s*(?:\\*\\s*)?${this.escapeRegExp(label)}\\s*[:：]?\\s*$`);
    }

    private escapeRegExp(text: string): string {
        return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    private visibleSelectDropdowns(): Locator {
        return this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
    }

    private async closeVisibleSelectDropdowns() {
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
            .toBe(0);
    }

    private dropdownOptions(dropdown: Locator): Locator {
        return dropdown.locator(
            '.ant-select-dropdown-menu-item:not(.ant-select-dropdown-menu-item-disabled):not([aria-disabled="true"]), .ant-select-item-option:not(.ant-select-item-option-disabled):not([aria-disabled="true"]), [role="option"]:not([aria-disabled="true"])'
        );
    }

    private async selectControlOption(selectControl: Locator, optionText: string) {
        await this.closeVisibleSelectDropdowns();
        await selectControl.click({ timeout: ACTION_TIMEOUT });
        const dropdown = this.visibleSelectDropdowns().last();
        await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const option = this.dropdownOptions(dropdown).filter({ hasText: optionText }).first();
        await this.activateDropdownOption(option);
        await this.closeVisibleSelectDropdowns();
    }

    private async activateDropdownOption(option: Locator) {
        await expect(option).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await option.evaluate((element) => {
            const target = element as HTMLElement;
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            for (const eventName of ['mousedown', 'mouseup', 'click']) {
                target.dispatchEvent(
                    new MouseEvent(eventName, {
                        bubbles: true,
                        cancelable: true,
                        view: window,
                    })
                );
            }
        });
    }

    private async clickRowOperation(labelName: string, operation: string) {
        const row = this.rowByLabelName(labelName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const link =
            (await this.visibleRowOperation(row, operation)) ??
            (await this.visibleFixedRightOperation(row, operation));
        if (!link) {
            const rowText = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
            const rowKey = await row.getAttribute('data-row-key').catch(() => null);
            const fixedRightRowCount = await this.fixedRightRows().count().catch(() => 0);
            throw new Error(
                `敏感标签「${labelName}」未找到可见操作「${operation}」。主表格行文本：${rowText}，行 key：${rowKey ?? ''}，固定右列行数：${fixedRightRowCount}`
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

    private async waitForDeleteOutcome(labelName: string): Promise<'deleted' | 'success' | 'blocked' | 'pending'> {
        let outcome: 'deleted' | 'success' | 'blocked' | 'pending' = 'pending';
        await expect
            .poll(
                async () => {
                    if (!(await this.rowByLabelName(labelName).isVisible().catch(() => false))) {
                        outcome = 'deleted';
                        return outcome;
                    }

                    const messageText = await this.visibleMessageText();
                    if (/删除成功|delete successfully/i.test(messageText)) {
                        outcome = 'success';
                        return outcome;
                    }
                    if (messageText) {
                        outcome = 'blocked';
                        return outcome;
                    }

                    return 'pending';
                },
                {
                    timeout: ASSERT_TIMEOUT,
                    intervals: [250, 500, 1_000],
                    message: `敏感标签「${labelName}」删除结果未在 ${ASSERT_TIMEOUT}ms 内返回`,
                }
            )
            .not.toBe('pending')
            .catch(() => undefined);

        return outcome;
    }

    private async visibleMessageText(): Promise<string> {
        const messages = await this.page
            .locator('.ant-message-notice-content:visible, .ant-notification-notice-message:visible, .ant-notification-notice-description:visible')
            .allInnerTexts()
            .catch(() => []);
        return messages.map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' / ');
    }

    private async confirmIfVisible() {
        const confirm = this.page.locator('.ant-modal-confirm').last();
        if (!(await confirm.isVisible().catch(() => false))) {
            return;
        }
        const button = confirm
            .locator('.ant-modal-confirm-btns')
            .getByRole('button')
            .filter({ hasText: /确定|确 定|是|不保存|关闭/ })
            .last();
        if (await button.isVisible().catch(() => false)) {
            await button.click({ timeout: ACTION_TIMEOUT, force: true });
        } else {
            await this.page.keyboard.press('Escape');
        }
    }
}
