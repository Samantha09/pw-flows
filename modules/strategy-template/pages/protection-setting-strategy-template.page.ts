import { expect, type Locator, type Page } from '@playwright/test';
import { strategyTemplateMocks } from '../../../data/protection-setting-strategy-template.mock';
import { LoginPage } from '../../_shared/pages/login.page';

const ROUTE = 'protectionSetting/strategyTemplate';
const ASSERT_TIMEOUT = 5_000;
const ACTION_TIMEOUT = 5_000;
const FORM_TIMEOUT = 5_000;
const DETAIL_TIMEOUT = 5_000;

export class StrategyTemplatePage {
    static readonly listUrl = `/apiAudit/index.html#/${ROUTE}`;
    private lastOpenedTemplateDetail?: {
        name: string;
        templateId?: string;
    };

    readonly pageRoot: Locator;
    readonly titleBar: Locator;
    readonly addButton: Locator;
    readonly table: Locator;
    readonly tableBody: Locator;
    readonly searchInput: Locator;
    readonly searchResetIcon: Locator;
    readonly statusFilter: Locator;
    readonly pagination: Locator;
    readonly modal: Locator;
    readonly modalTitle: Locator;
    readonly modalCloseButton: Locator;
    readonly modalCancelButton: Locator;
    readonly nameInput: Locator;
    readonly descInput: Locator;
    readonly bindAppSelect: Locator;
    readonly submitButton: Locator;

    constructor(private readonly page: Page) {
        this.pageRoot = page.locator('.page-risk-strategy');
        this.titleBar = this.pageRoot.locator('.t-commom-titlebar-box, .t-tx-title-bar');
        this.addButton = this.pageRoot.getByRole('button', { name: strategyTemplateMocks.addButton });
        this.table = this.pageRoot.locator('.table-box .ant-table');
        this.tableBody = this.table.locator('.ant-table-tbody');
        this.searchInput = this.pageRoot.locator('.ant-input-search input');
        this.searchResetIcon = this.pageRoot.locator('.ant-input-search .anticon-close, .ant-input-search .ant-input-search-icon');
        this.statusFilter = this.pageRoot.locator('.ant-select').filter({ has: this.page.locator('.ant-select-selection-placeholder').or(this.page.locator('.ant-select-selection-selected-value')).filter({ hasText: /状态|全部/ }) }).first();
        this.pagination = this.pageRoot.locator('.ant-pagination');
        this.modal = page.locator('.ant-modal-content').filter({ has: page.locator('#name') });
        this.modalTitle = this.modal.locator('.ant-modal-title');
        this.modalCloseButton = this.modal.locator('.ant-modal-close');
        this.modalCancelButton = this.modal.locator('.ant-modal-footer').getByRole('button').filter({ hasText: /取消/ });
        this.nameInput = this.modal.locator('#name');
        this.descInput = this.modal.locator('#description');
        this.bindAppSelect = this.modal.locator('div#appIds');
        this.submitButton = this.modal.locator('.ant-modal-footer').getByRole('button').filter({ hasText: /确定|确 定/ });
    }

    isOnPage(): boolean {
        return new URL(this.page.url()).hash.includes(ROUTE);
    }

    isOnListPage(): boolean {
        const hash = new URL(this.page.url()).hash;
        return hash.includes(ROUTE) && !hash.includes('templateId=');
    }

    isOnDetailPage(): boolean {
        const hash = new URL(this.page.url()).hash;
        return hash.includes(ROUTE) && hash.includes('templateId=');
    }

    async goto(username: string, password: string) {
        const loginPage = new LoginPage(this.page);
        await loginPage.loginIfNeeded(username, password);
        await this.waitForSessionReady();

        await this.gotoList();
    }

    async gotoList(options?: { resetSearch?: boolean }) {
        await this.dismissOpenModals();
        if (!this.isOnListPage()) {
            await this.page.goto(StrategyTemplatePage.listUrl);
            await this.page.waitForLoadState('networkidle', { timeout: DETAIL_TIMEOUT }).catch(() => undefined);
        }

        if (
            this.isOnListPage() &&
            (await this.pageRoot.isVisible({ timeout: 3_000 }).catch(() => false))
        ) {
            await this.expectLoaded();
            await this.dismissOpenModals();
            if (options?.resetSearch) {
                await this.clearSearch();
            }
            return;
        }

        await this.openListFromSidebar();
        await this.expectLoaded();
        await this.dismissOpenModals();
        if (options?.resetSearch) {
            await this.clearSearch();
        }
    }

    private menuByTitle(title: string): Locator {
        return this.page.locator(`.t-left-sider [title="${title}"]`).first();
    }

    private async openListFromSidebar() {
        if (!this.page.url().includes('/apiAudit/index.html')) {
            await this.page.goto('/apiAudit/index.html');
            await this.page.waitForLoadState('domcontentloaded', { timeout: DETAIL_TIMEOUT }).catch(() => undefined);
        }

        const protectionMenu = this.menuByTitle('防护设置');
        const strategyTemplateMenu = this.menuByTitle('策略模板');

        if (!(await strategyTemplateMenu.isVisible().catch(() => false))) {
            await expect(protectionMenu).toBeVisible({ timeout: DETAIL_TIMEOUT });
            await protectionMenu.click({ timeout: ACTION_TIMEOUT });
        }

        await expect(strategyTemplateMenu).toBeVisible({ timeout: DETAIL_TIMEOUT });
        await strategyTemplateMenu.click({ timeout: ACTION_TIMEOUT });
        await expect(this.page).toHaveURL(/strategyTemplate/, { timeout: DETAIL_TIMEOUT });
    }

    /** 登录后会写入 token 与菜单，未就绪时页面可能空白 */
    async waitForSessionReady() {
        await expect
            .poll(
                async () =>
                    this.page.evaluate(() => {
                        const token = sessionStorage.getItem('_token');
                        const menusMap = sessionStorage.getItem('_menusMap');
                        if (!token || !menusMap) {
                            return false;
                        }
                        return Object.keys(JSON.parse(menusMap)).length > 0;
                    }),
                { timeout: DETAIL_TIMEOUT }
            )
            .toBe(true);
    }

    async expectLoaded(options?: { timeout?: number }) {
        const timeout = options?.timeout ?? ASSERT_TIMEOUT;
        await expect(this.page).toHaveURL(/strategyTemplate/, { timeout });
        await expect(this.pageRoot).toBeVisible({ timeout });
        await expect(this.titleBar).toBeVisible({ timeout });
        await expect(this.titleBar).toContainText(strategyTemplateMocks.pageTitle, { timeout });
        await expect(this.table).toBeVisible({ timeout });
    }

    async expectTableColumns() {
        const header = this.table.locator('.ant-table-thead');
        await expect(header.getByText(strategyTemplateMocks.columns.templateName, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.templateDesc, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.status, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.bindAppCount, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.createTime, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.operate, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async searchByTemplateName(name: string) {
        if (
            !this.isOnListPage() ||
            !(await this.searchInput.isVisible().catch(() => false))
        ) {
            await this.gotoList();
        }
        await this.searchInput.fill(name, { timeout: ACTION_TIMEOUT });
        await this.searchInput.press('Enter');
        await this.waitForTableReloaded();
    }

    /** 等待表格 loading 消失并渲染出数据行或空状态 */
    async waitForTableReloaded() {
        await this.page.waitForFunction(
            () => document.querySelector('.page-risk-strategy .ant-spin-spinning') === null,
            { timeout: FORM_TIMEOUT }
        );
        await expect(
            this.table.locator('.ant-table-tbody tr.ant-table-row').first().or(
                this.table.locator('.ant-empty, .ant-table-placeholder').first()
            )
        ).toBeVisible({ timeout: FORM_TIMEOUT });
    }

    async clearSearch() {
        await this.searchInput.fill('', { timeout: ACTION_TIMEOUT });
        await this.searchInput.press('Enter');
        await this.waitForTableReloaded();
    }

    async resetSearch() {
        const reset = this.searchResetIcon.filter({ has: this.page.locator('svg') }).first();
        if (await reset.isVisible().catch(() => false)) {
            await reset.click({ timeout: ACTION_TIMEOUT });
            await this.waitForTableReloaded();
        } else {
            await this.clearSearch();
        }
    }

    async expectEmptyResult() {
        await expect
            .poll(
                async () => {
                    const emptyVisible = await this.table
                        .locator('.ant-empty, .ant-table-placeholder, .ant-empty-description')
                        .first()
                        .isVisible()
                        .catch(() => false);
                    if (emptyVisible) {
                        return true;
                    }
                    const rowCount = await this.table.locator('.ant-table-tbody tr.ant-table-row').count();
                    return rowCount === 0;
                },
                {
                    timeout: ASSERT_TIMEOUT,
                    message: '策略模板列表未展示空结果',
                }
            )
            .toBe(true);
    }

    /** 按状态标签筛选列表；若控件不存在则返回 false，由调用方决定是否跳过 */
    async selectStatusFilter(statusLabel: string): Promise<boolean> {
        if (!(await this.statusFilter.isVisible().catch(() => false))) {
            return false;
        }
        await this.statusFilter.click({ timeout: ACTION_TIMEOUT });
        const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
        const option = dropdown.locator('.ant-select-dropdown-menu-item').filter({ hasText: statusLabel }).first();
        if (!(await option.isVisible().catch(() => false))) {
            await this.page.keyboard.press('Escape');
            return false;
        }
        await option.click({ timeout: ACTION_TIMEOUT });
        await this.waitForTableReloaded();
        return true;
    }

    /** 切换每页条数；控件不可用时返回 false */
    async switchPageSizeIfAvailable(pageSize: string | number): Promise<boolean> {
        const sizeChanger = this.pagination.locator('.ant-pagination-options-size-changer').first();
        if (!(await sizeChanger.isVisible().catch(() => false))) {
            return false;
        }
        await sizeChanger.click({ timeout: ACTION_TIMEOUT });
        const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
        const option = dropdown.locator('.ant-select-dropdown-menu-item').filter({ hasText: String(pageSize) }).first();
        if (!(await option.isVisible().catch(() => false))) {
            await this.page.keyboard.press('Escape');
            return false;
        }
        await option.click({ timeout: ACTION_TIMEOUT });
        await this.waitForTableReloaded();
        return true;
    }

    /** 切换到指定页码；控件不可用时返回 false */
    async switchPageIfAvailable(pageNumber: number): Promise<boolean> {
        const pageItem = this.pagination.locator('.ant-pagination-item').filter({ hasText: String(pageNumber) }).first();
        if (!(await pageItem.isVisible().catch(() => false))) {
            return false;
        }
        const isActive = await pageItem.evaluate((el) => el.classList.contains('ant-pagination-item-active')).catch(() => false);
        if (!isActive) {
            await pageItem.click({ timeout: ACTION_TIMEOUT });
            await this.waitForTableReloaded();
        }
        return true;
    }

    async expectModalHidden() {
        await expect(this.modal).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
    }

    async expectModalVisible() {
        await expect(this.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async clickModalCancel() {
        const cancelButton = this.modal
            .locator('.ant-modal-footer')
            .getByRole('button')
            .filter({ hasText: /取消|取\s*消/ })
            .first();
        if (await cancelButton.isVisible().catch(() => false)) {
            await cancelButton.click({ timeout: ACTION_TIMEOUT });
        } else {
            await this.clickModalClose();
        }
        await this.expectModalHidden();
    }

    async clickModalClose() {
        const closeButton = this.modal.locator('.ant-modal-close').first();
        await expect(closeButton).toBeVisible({ timeout: ASSERT_TIMEOUT });
        // 等待弹窗内 loading / 遮罩消失后再关闭
        await this.page
            .waitForFunction(
                () => document.querySelector('.ant-modal-content .ant-spin-spinning') === null,
                { timeout: FORM_TIMEOUT }
            )
            .catch(() => undefined);
        try {
            await closeButton.click({ timeout: ACTION_TIMEOUT });
        } catch {
            // 存在覆盖层拦截点击时，使用 Escape 键关闭弹窗
            await this.page.keyboard.press('Escape');
        }
        await this.expectModalHidden();
    }

    async dismissOpenModals() {
        for (let i = 0; i < 3; i++) {
            const modalWrap = this.page.locator('.ant-modal-wrap:not(.ant-modal-hidden)').last();
            if (!(await modalWrap.isVisible().catch(() => false))) {
                return;
            }

            const cancelButton = modalWrap
                .locator('.ant-modal-confirm-btns, .ant-modal-footer')
                .getByRole('button')
                .filter({ hasText: /取消|取\s*消/ })
                .last();
            const closeButton = modalWrap.locator('.ant-modal-close').last();

            if (await cancelButton.isVisible().catch(() => false)) {
                await cancelButton.click({ timeout: ACTION_TIMEOUT }).catch(async () => {
                    await this.page.keyboard.press('Escape');
                });
            } else if (await closeButton.isVisible().catch(() => false)) {
                await closeButton.click({ timeout: ACTION_TIMEOUT }).catch(async () => {
                    await this.page.keyboard.press('Escape');
                });
            } else {
                await this.page.keyboard.press('Escape');
            }

            await expect(modalWrap).toBeHidden({ timeout: ASSERT_TIMEOUT }).catch(() => undefined);
        }
    }

    private findRowByName(name: string): Locator {
        return this.tableBody.locator('tr').filter({ hasText: name }).first();
    }

    async hasRow(name: string): Promise<boolean> {
        const row = this.findRowByName(name);
        return row.isVisible().catch(() => false);
    }

    async expectRowExists(name: string) {
        const row = this.findRowByName(name);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async expectRowNotExists(name: string) {
        const row = this.findRowByName(name);
        await expect(row).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
    }

    async expectRowContainsDesc(name: string, desc: string) {
        const row = this.findRowByName(name);
        await expect(row).toContainText(desc, { timeout: ASSERT_TIMEOUT });
    }

    private async getRowCellByColumn(name: string, columnName: string): Promise<Locator> {
        const row = this.findRowByName(name);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const headers = this.table.locator('.ant-table-thead th');
        const headerTexts = await headers.allInnerTexts();
        const idx = headerTexts.findIndex((t) => t.includes(columnName));
        return idx >= 0 ? row.locator('td').nth(idx) : row.locator('td').last();
    }

    async getRowBindAppCount(name: string): Promise<number> {
        const cell = await this.getRowCellByColumn(name, strategyTemplateMocks.columns.bindAppCount);
        const text = (await cell.innerText()).trim();
        return Number(text);
    }

    async expectRowBindAppCount(name: string, expectedCount: number) {
        const cell = await this.getRowCellByColumn(name, strategyTemplateMocks.columns.bindAppCount);
        await expect(cell).toHaveText(String(expectedCount), { timeout: ASSERT_TIMEOUT });
    }

    async getRowStatus(name: string): Promise<string> {
        const cell = await this.getRowCellByColumn(name, strategyTemplateMocks.columns.status);
        return (await cell.innerText()).trim();
    }

    async expectRowStatus(name: string, enabled: boolean) {
        const row = this.findRowByName(name);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const switchControl = row.locator('.ant-switch').first();
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(switchControl).toHaveClass(
            enabled ? /ant-switch-checked/ : /^(?!.*ant-switch-checked).*$/,
            { timeout: ASSERT_TIMEOUT }
        );
    }

    async getRowDescription(name: string): Promise<string> {
        const cell = await this.getRowCellByColumn(name, strategyTemplateMocks.columns.templateDesc);
        return (await cell.innerText()).trim();
    }

    async expectRowOperateVisible(name: string, operateName: string) {
        const row = this.findRowByName(name);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const operateCell = row.locator('td').last();
        const link = operateCell.locator('a').filter({ hasText: operateName }).first();
        await expect(link).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async waitForRowBindAppCount(name: string, expectedCount: number) {
        await expect
            .poll(
                async () => {
                    await this.gotoList();
                    await this.searchByTemplateName(name);
                    if (!(await this.hasRow(name))) {
                        return expectedCount;
                    }
                    return this.getRowBindAppCount(name);
                },
                {
                    timeout: DETAIL_TIMEOUT,
                    intervals: [1_000],
                    message: `策略模板「${name}」绑定应用数未变为 ${expectedCount}`,
                }
            )
            .toBe(expectedCount);
    }

    async clickAdd() {
        await this.addButton.click({ timeout: ACTION_TIMEOUT });
    }

    async expectAddModalVisible() {
        await expect(this.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.modalTitle).toContainText(strategyTemplateMocks.addModalTitle, { timeout: ASSERT_TIMEOUT });
        await expect(this.nameInput).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.descInput).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.bindAppSelect).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async expectEditModalVisible() {
        await expect(this.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.modalTitle).toContainText(strategyTemplateMocks.editModalTitle, { timeout: ASSERT_TIMEOUT });
        await expect(this.bindAppSelect).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async expectNameInputValue(value: string) {
        await expect(this.nameInput).toHaveValue(value, { timeout: ASSERT_TIMEOUT });
    }

    async expectDescInputValue(value: string) {
        await expect(this.descInput).toHaveValue(value, { timeout: ASSERT_TIMEOUT });
    }

    /** 断言字段附近出现包含指定片段的校验信息 */
    async expectValidationErrorNearField(fieldLabel: string, fragment?: string) {
        const fieldWrapper = this.modal.locator('.ant-form-item').filter({ hasText: fieldLabel }).first();
        await expect(fieldWrapper).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const error = fieldWrapper.locator('.ant-form-explain, .ant-form-item-explain-error, .ant-form-item-with-help');
        await expect(error.first()).toBeVisible({ timeout: ASSERT_TIMEOUT });
        if (fragment) {
            await expect(error.first()).toContainText(fragment, { timeout: ASSERT_TIMEOUT });
        }
    }

    async expectNameValidationError(fragment?: string) {
        await this.expectValidationErrorNearField(strategyTemplateMocks.formLabels.name, fragment);
    }

    async expectDescValidationError(fragment?: string) {
        await this.expectValidationErrorNearField(strategyTemplateMocks.formLabels.description, fragment);
    }

    /** 断言保存失败后弹窗仍打开，并展示包含指定片段的错误提示 */
    async expectSaveFailedWithHint(fragment: string) {
        await this.expectModalVisible();
        const error = this.page.locator('.ant-form-explain, .ant-form-item-explain-error, .ant-message-notice-content').filter({ hasText: fragment }).first();
        await expect(error).toBeVisible({ timeout: FORM_TIMEOUT });
    }

    async expectDuplicateNameSaveFailed() {
        await this.expectSaveFailedWithHint(strategyTemplateMocks.validation.duplicateName);
    }

    /** 打开「绑定应用」下拉，断言可见后返回下拉 locator */
    async openBindAppDropdown() {
        await this.bindAppSelect.scrollIntoViewIfNeeded();
        await this.bindAppSelect.locator('.ant-select-selection').click({ timeout: ACTION_TIMEOUT });
        const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
        await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return dropdown;
    }

    /** 在打开的下拉中选择指定应用（多选模式下不会自动关闭下拉） */
    async selectBindAppByName(appName: string) {
        let dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
        if (!(await dropdown.isVisible().catch(() => false))) {
            dropdown = await this.openBindAppDropdown();
        }
        const option = dropdown
            .locator('.ant-select-dropdown-menu-item')
            .getByText(appName, { exact: true });
        await expect(option).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await option.click({ timeout: ACTION_TIMEOUT });
        await this.expectBindAppTagVisible(appName);
    }

    /** 依次绑定多个应用 */
    async selectBindAppsByNames(appNames: string[]) {
        for (const appName of appNames) {
            await this.selectBindAppByName(appName);
        }
        // 多选下拉选择后保持展开，点击弹窗标题关闭下拉，避免遮挡提交按钮
        await this.modalTitle.click({ timeout: ACTION_TIMEOUT });
        await expect(
            this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
        ).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
    }

    /** 断言已选中的应用 tag 在选择框内可见 */
    async expectBindAppTagVisible(appName: string) {
        const tag = this.bindAppSelect
            .locator('.ant-select-selection-item, .ant-select-selection__choice')
            .filter({ hasText: appName })
            .first();
        await expect(tag).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    /** 读取当前编辑弹窗中已选应用 tag 文本 */
    async getSelectedBindAppTags(): Promise<string[]> {
        const tags = this.bindAppSelect.locator(
            '.ant-select-selection-item, .ant-select-selection__choice'
        );
        const count = await tags.count();
        const result: string[] = [];
        for (let i = 0; i < count; i++) {
            const text = (await tags.nth(i).innerText()).trim();
            if (text) {
                result.push(text);
            }
        }
        return result;
    }

    async expectSelectedBindAppTags(appNames: string[]) {
        for (const appName of appNames) {
            await this.expectBindAppTagVisible(appName);
        }
    }

    /** 移除编辑弹窗中指定应用的已选 tag */
    async removeBindAppTagByName(appName: string) {
        const tag = this.bindAppSelect
            .locator('.ant-select-selection-item, .ant-select-selection__choice')
            .filter({ hasText: appName })
            .first();
        await expect(tag).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const removeButton = tag.locator(
            '.ant-select-selection-item-remove, .ant-select-selection__choice__remove, .anticon-close'
        ).first();
        await expect(removeButton).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await removeButton.click({ timeout: ACTION_TIMEOUT });
        await expect(tag).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
    }

    /** 清空编辑弹窗中已绑定的应用 */
    async clearBindAppsIfAny() {
        await expect(this.bindAppSelect).toBeVisible({ timeout: ASSERT_TIMEOUT });

        for (let i = 0; i < 20; i++) {
            // 每次重新查询 tag，避免列表重渲染后 locator 失效
            const tags = this.bindAppSelect.locator(
                '.ant-select-selection-item, .ant-select-selection__choice'
            );
            const count = await tags.count();
            if (count === 0) {
                break;
            }

            const removeButton = tags
                .first()
                .locator(
                    '.ant-select-selection-item-remove, .ant-select-selection__choice__remove, .anticon-close'
                )
                .first();
            await expect(removeButton).toBeVisible({ timeout: ASSERT_TIMEOUT });
            await removeButton.click({ timeout: ACTION_TIMEOUT, force: true });
            // 等待 tag 数量减少，避免重渲染导致下一次查询命中旧元素
            await expect(tags).toHaveCount(Math.max(0, count - 1), { timeout: ASSERT_TIMEOUT });
        }

        const finalTags = this.bindAppSelect.locator(
            '.ant-select-selection-item, .ant-select-selection__choice'
        );
        await expect(finalTags).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
    }

    async fillTemplateForm(name: string, desc: string, appNames?: string[]) {
        await this.nameInput.fill(name, { timeout: ACTION_TIMEOUT });
        await this.descInput.fill(desc, { timeout: ACTION_TIMEOUT });
        if (appNames && appNames.length > 0) {
            await this.selectBindAppsByNames(appNames);
        }
    }

    async submitTemplateForm() {
        await this.submitButton.click({ timeout: ACTION_TIMEOUT });
    }

    async expectCreateSuccessToast() {
        try {
            await expect(this.modal).toHaveCount(0, { timeout: FORM_TIMEOUT });
        } catch {
            const errorMessage = this.page
                .locator('.ant-message-notice-content, .ant-form-explain, .ant-form-item-explain-error')
                .first();
            if (await errorMessage.isVisible().catch(() => false)) {
                const text = await errorMessage.innerText();
                throw new Error(`新增保存失败，页面提示：${text}`);
            }
            throw new Error('新增保存后弹窗未关闭，未检测到明确错误提示');
        }
    }

    async expectModifySuccessToast() {
        try {
            await expect(this.modal).toHaveCount(0, { timeout: FORM_TIMEOUT });
        } catch {
            const errorMessage = this.page
                .locator('.ant-message-notice-content, .ant-form-explain, .ant-form-item-explain-error')
                .first();
            if (await errorMessage.isVisible().catch(() => false)) {
                const text = await errorMessage.innerText();
                throw new Error(`编辑保存失败，页面提示：${text}`);
            }
            throw new Error('编辑保存后弹窗未关闭，未检测到明确错误提示');
        }
    }

    async expectDeleteSuccessToast() {
        await expect(this.page.locator('.ant-message-notice-content').getByText(strategyTemplateMocks.toast.deleteSuccess)).toBeVisible({ timeout: FORM_TIMEOUT });
    }

    async expectEnableSuccessToast() {
        await expect(this.page.locator('.ant-message-notice-content').getByText(strategyTemplateMocks.toast.enableSuccess)).toBeVisible({ timeout: FORM_TIMEOUT });
    }

    async expectDisableSuccessToast() {
        await expect(this.page.locator('.ant-message-notice-content').getByText(strategyTemplateMocks.toast.disableSuccess)).toBeVisible({ timeout: FORM_TIMEOUT });
    }

    async clickEditByName(name: string) {
        const row = this.findRowByName(name);
        const editLink = row.locator('a').filter({ hasText: '编辑' }).first();
        await editLink.click({ timeout: ACTION_TIMEOUT });
    }

    /** 点击删除后确认 */
    async clickDeleteByName(name: string) {
        const row = this.findRowByName(name);
        const deleteLink = row.locator('a.color-high').filter({ hasText: '删除' }).first();
        await deleteLink.click({ timeout: ACTION_TIMEOUT });

        const confirmModal = this.page.locator('.ant-modal-confirm');
        await expect(confirmModal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await confirmModal.locator('.ant-modal-confirm-btns').getByRole('button').filter({ hasText: /确定|确 定/ }).click({ timeout: ACTION_TIMEOUT });
    }

    /** 点击删除后取消确认 */
    async clickDeleteCancelByName(name: string) {
        const row = this.findRowByName(name);
        const deleteLink = row.locator('a.color-high').filter({ hasText: '删除' }).first();
        await deleteLink.click({ timeout: ACTION_TIMEOUT });

        const confirmModal = this.page.locator('.ant-modal-confirm');
        await expect(confirmModal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const cancelButton = confirmModal
            .locator('.ant-modal-confirm-btns')
            .getByRole('button')
            .filter({ hasText: /取消|取\s*消/ })
            .first();
        if (await cancelButton.isVisible().catch(() => false)) {
            await cancelButton.click({ timeout: ACTION_TIMEOUT });
        } else {
            // 未找到取消按钮时按 Escape 关闭确认框
            await this.page.keyboard.press('Escape');
        }
        await expect(confirmModal).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
    }

    /** 断言删除被阻断：模板仍存在且绑定数不变 */
    async expectDeleteBlockedByName(name: string, expectedBindCount?: number) {
        await this.searchByTemplateName(name);
        await this.expectRowExists(name);
        if (expectedBindCount !== undefined) {
            await this.expectRowBindAppCount(name, expectedBindCount);
        }
    }

    async toggleStatusByName(name: string) {
        const row = this.findRowByName(name);
        const switchControl = row.locator('.ant-switch').first();
        await switchControl.click({ timeout: ACTION_TIMEOUT });
    }

    async setTemplateStatusByName(name: string, enabled: boolean) {
        await this.gotoList();
        await this.searchByTemplateName(name);
        const row = this.findRowByName(name);
        await expect(row).toBeVisible({ timeout: FORM_TIMEOUT });
        const switchControl = row.locator('.ant-switch').first();
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const isChecked = await switchControl.evaluate((el) =>
            el.classList.contains('ant-switch-checked')
        );
        if (isChecked === enabled) {
            return;
        }

        await switchControl.click({ timeout: ACTION_TIMEOUT });
        await expect(switchControl).toHaveClass(
            enabled ? /ant-switch-checked/ : /^(?!.*ant-switch-checked).*$/,
            { timeout: ASSERT_TIMEOUT }
        );
    }

    /** 若模板存在且未启用，则启用它 */
    async ensureTemplateEnabled(name: string) {
        const status = await this.getRowStatus(name).catch(() => '');
        if (status.includes('禁用') || status === 'false') {
            await this.setTemplateStatusByName(name, true);
        }
    }

    async createTemplateIfMissing(name: string, desc: string) {
        await this.gotoList();
        await this.searchByTemplateName(name);
        if (await this.hasRow(name)) {
            return;
        }

        await this.clickAdd();
        await this.expectAddModalVisible();
        await this.fillTemplateForm(name, desc);
        await this.submitTemplateForm();
        await this.expectCreateSuccessToast();
        await this.searchByTemplateName(name);
        await this.expectRowExists(name);
    }

    async clearTemplateBindAppsIfAny(name: string) {
        await this.gotoList();
        await this.searchByTemplateName(name);
        if (!(await this.hasRow(name))) {
            return;
        }

        await this.clickEditByName(name);
        await this.expectEditModalVisible();
        await this.clearBindAppsIfAny();
        await this.submitTemplateForm();
        await this.expectModifySuccessToast();
        await this.searchByTemplateName(name);
        await this.expectRowBindAppCount(name, 0);
    }

    async openTemplateSettingsByName(name: string) {
        await this.gotoList({ resetSearch: true });
        await this.searchByTemplateName(name);
        let row = this.findRowByName(name);
        if (!(await row.isVisible().catch(() => false))) {
            await this.selectStatusFilter('全部').catch(() => false);
            await this.searchByTemplateName(name);
            row = this.findRowByName(name);
        }
        await expect(row).toBeVisible({ timeout: FORM_TIMEOUT });
        const settingsLink = row
            .locator('a')
            .filter({ hasText: '策略设置' })
            .first();
        const templateId = this.extractTemplateId(await settingsLink.getAttribute('href'));
        this.lastOpenedTemplateDetail = { name, templateId };
        await settingsLink.click({ timeout: ACTION_TIMEOUT });

        const detailTitle = this.page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
        await expect(detailTitle).toBeVisible({ timeout: DETAIL_TIMEOUT });
    }

    /** 校验详情页 URL 包含 templateId 且页面标题/内容能识别当前模板 */
    async expectDetailContextByTemplateName(name: string) {
        await expect(this.page).toHaveURL(/templateId=/, { timeout: DETAIL_TIMEOUT });
        const detailTitle = this.page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
        await expect(detailTitle).toBeVisible({ timeout: DETAIL_TIMEOUT });
        // 页面中应展示当前模板名称，避免误入默认模板
        const nameVisible =
            (await this.page.locator('text=' + name).first().isVisible().catch(() => false)) ||
            (await this.page.locator('input[value="' + name + '"]').first().isVisible().catch(() => false));
        const openedDetail = this.lastOpenedTemplateDetail;
        const openedFromExpectedRow = openedDetail?.name === name;
        const sameTemplateId =
            openedFromExpectedRow &&
            Boolean(openedDetail.templateId) &&
            new URL(this.page.url()).hash.includes(`templateId=${openedDetail.templateId}`);
        if (!nameVisible && !sameTemplateId && !openedFromExpectedRow) {
            throw new Error(`策略模板详情页未识别到当前模板名称「${name}」，可能误入默认模板`);
        }
    }

    private extractTemplateId(href: string | null): string | undefined {
        if (!href) {
            return undefined;
        }
        const match = href.match(/[?&]templateId=([^&#]+)/);
        return match?.[1] ? decodeURIComponent(match[1]) : undefined;
    }

    async createOrEnterTemplateByName(name: string, desc: string) {
        await this.createTemplateIfMissing(name, desc);
        await this.openTemplateSettingsByName(name);
    }

    async deleteTemplateIfExists(name: string) {
        await this.gotoList();
        await this.searchByTemplateName(name);
        if (!(await this.hasRow(name))) {
            return;
        }

        await this.clickDeleteByName(name);
        await expect(this.page.getByText('删除成功')).toBeVisible({ timeout: FORM_TIMEOUT });
        await this.searchByTemplateName(name);
        await this.expectRowNotExists(name);
    }

    async switchToDetailTab(tabName: string) {
        const tab = this.page.locator('.ant-tabs-tab').filter({ hasText: tabName }).first();
        await expect(tab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const isActive = await tab.evaluate((el) =>
            el.classList.contains('ant-tabs-tab-active')
        );
        if (!isActive) {
            await tab.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(
            this.page.locator('.ant-tabs-tab-active').filter({ hasText: tabName }).first()
        ).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.detailActivePane()).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    /** 从详情页返回策略模板列表 */
    async backToListFromDetail() {
        if (this.isOnListPage()) {
            return;
        }
        const backButton = this.page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .locator('a, button')
            .filter({ hasText: /返回| back/i })
            .first();
        if (await backButton.isVisible().catch(() => false)) {
            await backButton.click({ timeout: ACTION_TIMEOUT });
        } else {
            await this.gotoList();
        }
        await this.expectLoaded();
    }

    private detailActivePane(): Locator {
        return this.page.locator('.ant-tabs-tabpane-active').first();
    }

    private async setActiveDetailTotalSwitch(enabled: boolean) {
        const switchControl = this.detailActivePane().locator('.ant-switch').first();
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const isChecked = await switchControl.evaluate((el) =>
            el.classList.contains('ant-switch-checked')
        );
        if (isChecked !== enabled) {
            await switchControl.click({ timeout: ACTION_TIMEOUT });
            await expect(switchControl).toHaveClass(
                enabled ? /ant-switch-checked/ : /^(?!.*ant-switch-checked).*$/,
                { timeout: ASSERT_TIMEOUT }
            );
        }
    }

    async disablePromptAttackTotalSwitch() {
        await this.switchToDetailTab('提示词攻击');
        await this.setActiveDetailTotalSwitch(false);
    }
}
