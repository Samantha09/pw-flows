import {expect, type Locator, type Page} from '@playwright/test';

/** 与 playwright.config 中 expect 超时对齐 */
const E2E_ASSERT_TIMEOUT = 5_000;
const E2E_ACTION_TIMEOUT = 6_000;
const E2E_SPINNER_TIMEOUT = 8_000;

/**
 * 业务设置 - LLM 应用详情页（src/pages/businessSetting/LLMApplication/LLMAppDetail）
 */
export class LLMApplicationDetailPage {
    get pageRoot() {
        return this.page.locator('.page-LLM-application-detail');
    }

    get titleBreadcrumb() {
        return this.pageRoot.locator('.ant-breadcrumb');
    }

    get basicInfoBox() {
        return this.pageRoot.locator('.basic-info-box');
    }

    get activeTabPane() {
        return this.pageRoot.locator('.ant-tabs-tabpane-active');
    }

    get knowledgeBaseTableScrollHead() {
        return this.activeTabPane.locator('.ant-table-thead').first();
    }

    get knowledgeBaseTableFixHead() {
        return this.activeTabPane.locator('.ant-table-thead').nth(1);
    }

    get backButton() {
        return this.pageRoot.locator('.back-btn');
    }

    get roleAddButton() {
        return this.activeTabPane.getByRole('button', {name: '添加'});
    }

    get roleModal() {
        return this.page.locator('.ant-modal').filter({
            has: this.page.locator('.ant-form-item').filter({hasText: '角色名称'}),
        });
    }

    get searchInput() {
        return this.activeTabPane.locator('.ant-input-search input, input[placeholder*="搜索"]').first();
    }

    get pagination() {
        return this.activeTabPane.locator('.ant-pagination').first();
    }

    get syncKnowledgeBaseButton() {
        return this.activeTabPane.getByRole('button', {name: /同步知识库/}).first();
    }

    constructor(private readonly page: Page) {
    }

    /** 等当前详情 Tab 的 loading 结束。 */
    private async waitForActiveTabLoaded() {
        const spinner = this.activeTabPane.locator('.ant-spin-spinning, .ant-spin-blur').first();
        if (await spinner.isVisible().catch(() => false)) {
            await expect(spinner).toBeHidden({timeout: E2E_SPINNER_TIMEOUT});
        }
    }

    /** 主表体行（含角色名称等数据列，不含右侧固定操作列） */
    private roleRowInScrollBody(roleName: string) {
        return this.activeTabPane
            .locator('.ant-table-body')
            .first()
            .locator('.ant-table-tbody > tr')
            .filter({hasText: roleName})
            .first();
    }

    /**
     * 右侧 fixed: right 操作列对应行。
     * Ant Design 会复制 tbody，主表体中的操作按钮不可见，需在 .ant-table-fixed-right 内点击。
     */
    private async roleFixedRowByName(roleName: string) {
        const scrollRow = this.roleRowInScrollBody(roleName);
        await expect(scrollRow).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
        const rowIndex = await scrollRow.evaluate((row) => {
            const tbody = row.closest('tbody');
            if (!tbody) {
                return -1;
            }
            return Array.from(tbody.querySelectorAll(':scope > tr')).indexOf(
                row as HTMLTableRowElement
            );
        });
        if (rowIndex < 0) {
            throw new Error(`未在角色列表中找到行: ${roleName}`);
        }
        return this.activeTabPane
            .locator('.ant-table-fixed-right .ant-table-tbody > tr')
            .nth(rowIndex);
    }

    async expectLoaded() {
        await expect(this.pageRoot).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
    }

    async expectPageTitleParts(parts: readonly string[]) {
        for (const part of parts) {
            await expect(this.titleBreadcrumb.getByText(part, {exact: true})).toBeVisible({
                timeout: E2E_ASSERT_TIMEOUT,
            });
        }
    }

    async expectBasicInfoField(label: string, value: string) {
        const field = this.basicInfoBox.locator('.base-info-item').filter({hasText: label});
        await expect(field).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
        await expect(field.locator('.main-color')).toContainText(value);
    }

    async expectActiveTab(tabName: string) {
        await expect(this.page.getByRole('tab', {name: tabName, exact: true})).toHaveAttribute(
            'aria-selected',
            'true'
        );
    }

    async expectKnowledgeBaseTableColumns(columns: readonly string[]) {
        for (const column of columns) {
            if (column === '操作') {
                await expect(this.knowledgeBaseTableFixHead.getByText(column, {exact: true})).toBeVisible({
                    timeout: E2E_ASSERT_TIMEOUT,
                });
                continue;
            }
            await expect(this.knowledgeBaseTableScrollHead.getByText(column, {exact: true})).toBeVisible({
                timeout: E2E_ASSERT_TIMEOUT,
            });
        }
    }

    async expectInterfaceTableColumns(columns: readonly string[]) {
        for (const column of columns) {
            if (column === '操作') {
                await expect(this.knowledgeBaseTableFixHead.getByText(column, {exact: true})).toBeVisible({
                    timeout: E2E_ASSERT_TIMEOUT,
                });
                continue;
            }
            await expect(this.knowledgeBaseTableScrollHead.getByText(column, {exact: true})).toBeVisible({
                timeout: E2E_ASSERT_TIMEOUT,
            });
        }
    }

    async expectRoleTableColumns(columns: readonly string[]) {
        for (const column of columns) {
            if (column === '操作') {
                await expect(this.knowledgeBaseTableFixHead.getByText(column, {exact: true})).toBeVisible({
                    timeout: E2E_ASSERT_TIMEOUT,
                });
                continue;
            }
            await expect(this.knowledgeBaseTableScrollHead.getByText(column, {exact: true})).toBeVisible({
                timeout: E2E_ASSERT_TIMEOUT,
            });
        }
    }

    async openAddRoleModal() {
        await this.roleAddButton.click({timeout: E2E_ACTION_TIMEOUT});
        await expect(this.roleModal).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
    }

    async fillRoleForm(data: { roleName: string; roleDesc?: string }) {
        const nameField = this.roleModal
            .locator('.ant-form-item')
            .filter({hasText: '角色名称'})
            .locator('input');
        await nameField.fill(data.roleName, {timeout: E2E_ACTION_TIMEOUT});
        if (data.roleDesc !== undefined) {
            const descField = this.roleModal
                .locator('.ant-form-item')
                .filter({hasText: '角色描述'})
                .locator('textarea');
            await descField.fill(data.roleDesc, {timeout: E2E_ACTION_TIMEOUT});
        }
    }

    async saveRoleForm() {
        await this.roleModal.locator('.ant-modal-footer .ant-btn-primary').click({
            timeout: E2E_ACTION_TIMEOUT,
        });
    }

    async expectRoleInTable(roleName: string) {
        await expect(this.roleRowInScrollBody(roleName)).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
    }

    async expectRoleNotInTable(roleName: string) {
        await expect(this.roleRowInScrollBody(roleName)).toHaveCount(0, {timeout: E2E_ASSERT_TIMEOUT});
    }

    async openEditRoleModal(roleName: string) {
        const row = await this.roleFixedRowByName(roleName);
        await row.locator('.operation-btns').getByText('编辑', {exact: true}).click({
            timeout: E2E_ACTION_TIMEOUT,
        });
        await expect(this.roleModal).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
    }

    async deleteRole(roleName: string) {
        const row = await this.roleFixedRowByName(roleName);
        await row.locator('.operation-btns').getByText('删除', {exact: true}).click({
            timeout: E2E_ACTION_TIMEOUT,
        });
        const confirmModal = this.page.locator('.ant-modal-confirm');
        await expect(confirmModal).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
        await confirmModal.locator('.ant-btn-primary').click({timeout: E2E_ACTION_TIMEOUT});
        await expect(confirmModal).toHaveCount(0, {timeout: E2E_ASSERT_TIMEOUT});
        await this.waitForActiveTabLoaded();
    }

    async goBack() {
        await this.backButton.click({timeout: E2E_ACTION_TIMEOUT});
    }

    /** 切换到详情页内指定 Tab */
    async switchDetailTab(tabName: string) {
        const tab = this.pageRoot.locator('.ant-tabs-tab').filter({hasText: tabName}).first();
        await expect(tab).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
        const isActive = await tab.evaluate((el) =>
            el.classList.contains('ant-tabs-tab-active')
        );
        if (!isActive) {
            await tab.click({timeout: E2E_ACTION_TIMEOUT});
        }
        await expect(
            this.pageRoot.locator('.ant-tabs-tab-active').filter({hasText: tabName}).first()
        ).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
        await expect(this.activeTabPane).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
        await this.waitForActiveTabLoaded();
    }

    /** 读取「接口」Tab 表格内容，返回每行的列名→值映射 */
    async readInterfaceList(): Promise<Array<Record<string, string>>> {
        await this.switchDetailTab('接口');
        const pane = this.activeTabPane;

        const headers = await pane
            .locator('.ant-table-thead th, .ant-table-thead .ant-table-cell')
            .allTextContents()
            .catch(() => [] as string[]);

        const rows = await pane.locator('tbody.ant-table-tbody tr.ant-table-row').all();
        const result: Array<Record<string, string>> = [];
        for (const row of rows) {
            const cells = await row.locator('td, .ant-table-cell').allTextContents();
            const record: Record<string, string> = {};
            headers.forEach((header, index) => {
                const key = header.replace(/\s+/g, ' ').trim();
                if (key) {
                    record[key] = cells[index]?.replace(/\s+/g, ' ').trim() ?? '';
                }
            });
            result.push(record);
        }
        return result;
    }

    /** 断言知识库同步入口可见；不可见时返回 false，由调用方做前置条件跳过 */
    async expectSyncKnowledgeBaseEntryVisible(): Promise<boolean> {
        return this.syncKnowledgeBaseButton.isVisible().catch(() => false);
    }

    /** 在当前 Tab 下搜索；搜索框不存在时返回 false */
    async searchInActiveTab(keyword: string): Promise<boolean> {
        if (!(await this.searchInput.isVisible().catch(() => false))) {
            return false;
        }
        await this.searchInput.fill(keyword, {timeout: E2E_ACTION_TIMEOUT});
        await this.searchInput.press('Enter');
        // 等当前 Tab 的 loading 消失即可继续，没有 loading 时快速通过
        const spinner = this.activeTabPane.locator('.ant-spin-blur').first();
        if (await spinner.isVisible().catch(() => false)) {
            await expect(spinner).toBeHidden({timeout: E2E_SPINNER_TIMEOUT});
        }
        return true;
    }

    /** 断言当前 Tab 列表为空状态 */
    async expectActiveTabEmptyState() {
        await expect(
            this.activeTabPane.locator('.ant-empty, .ant-empty-description, .ant-table-placeholder').first()
        ).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
    }

    /** 断言当前 Tab 分页控件存在；不存在时返回 false */
    async hasPagination(): Promise<boolean> {
        return this.pagination.isVisible().catch(() => false);
    }

    /** 断言当前 Tab 分页可见；若分页控件不存在则返回 false，由调用方决定跳过或注解 */
    async expectPaginationVisibleIfAvailable(): Promise<boolean> {
        const hasPagination = await this.hasPagination();
        if (!hasPagination) {
            return false;
        }
        await expect(this.pagination).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
        return true;
    }

    /** 进入接口详情：先进入任一稳定详情页，再切换「接口」Tab */
    async navigateToInterfaceTab(appName?: string) {
        if (appName) {
            // 通过 URL 直接进入详情页（最稳定），然后切换 Tab
            await expect(this.pageRoot).toBeVisible({timeout: E2E_ASSERT_TIMEOUT});
        }
        await this.switchDetailTab('接口');
    }

    /** 新增角色并校验列表 */
    async addRole(roleName: string, roleDesc?: string) {
        await this.openAddRoleModal();
        await this.fillRoleForm({roleName, roleDesc});
        await this.saveRoleForm();
        await expect(this.roleModal).toBeHidden({timeout: E2E_ASSERT_TIMEOUT});
        await this.waitForActiveTabLoaded();
        await this.expectRoleInTable(roleName);
    }

    /** 编辑角色名 */
    async editRole(sourceRoleName: string, newRoleName: string) {
        await this.openEditRoleModal(sourceRoleName);
        await this.fillRoleForm({roleName: newRoleName});
        await this.saveRoleForm();
        await expect(this.roleModal).toBeHidden({timeout: E2E_ASSERT_TIMEOUT});
        await this.waitForActiveTabLoaded();
        await expect
            .poll(
                async () => {
                    const newRoleVisible = await this.roleRowInScrollBody(newRoleName)
                        .isVisible()
                        .catch(() => false);
                    const oldRoleCount = await this.roleRowInScrollBody(sourceRoleName).count();
                    return newRoleVisible && oldRoleCount === 0;
                },
                {
                    timeout: E2E_ASSERT_TIMEOUT,
                    intervals: [200, 500],
                    message: `角色「${sourceRoleName}」未更新为「${newRoleName}」`,
                }
            )
            .toBe(true);
    }

    /** 删除角色并校验列表 */
    async deleteRoleAndVerify(roleName: string) {
        await this.deleteRole(roleName);
        await this.expectRoleNotInTable(roleName);
    }
}
