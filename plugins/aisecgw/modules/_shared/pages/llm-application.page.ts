import { expect, type Locator, type Page } from '@playwright/test';
import type {
    AddLLMAppFormMock,
    AddLLMModelFormMock,
    LLMAppAddressMock,
    LLMAppAdvancedFormMock,
    LLMAppBasicFormMock,
    LLMModelBasicFormMock,
} from '../../../data/llm-application.mock';

/** 与 playwright.config 中 expect / action 超时对齐，便于快速失败 */
const E2E_ASSERT_TIMEOUT = 5_000;
const E2E_ACTION_TIMEOUT = 6_000;
const E2E_DROPDOWN_CLOSE_TIMEOUT = 2_000;
const E2E_SPINNER_TIMEOUT = 8_000;
const E2E_SAVE_TIMEOUT = 15_000;
const E2E_CARD_PAGE_SEARCH_LIMIT = 20;
const E2E_MODEL_PAGE_SEARCH_LIMIT = 20;

/** 列表页路由片段（不含 appId 时为列表，含 appId 时为详情） */
export const LLM_APPLICATION_LIST_ROUTE = 'businessSetting/applicationConfiguration';

/** 大模型弹窗字段 ID 集合 */
const MODEL_FIELD_IDS = {
    modelName: 'appName',
    providerModelKey: 'providerModelKey',
    strategyTemplateId: 'strategyTemplateId',
    proxyAddressProtocol: 'proxyAddressProtocol',
    proxyAddress: 'proxyAddress',
    targetAddressProtocol: 'targetAddressProtocol',
    targetAddress: 'targetAddress',
    balance: 'balance',
    websocketEnable: 'websocketEnable',
} as const;

/**
 * 业务设置 - LLM应用页面（src/pages/businessSetting/LLMApplication）
 */
export class LLMApplicationPage {
    static readonly listUrl = `/apiAudit/index.html#/${LLM_APPLICATION_LIST_ROUTE}`;

    get pageRoot() {
        return this.page.locator('.page-LLM-application');
    }

    get tabApp() {
        return this.page.getByRole('tab', { name: '大模型应用' });
    }

    get tabModel() {
        return this.page.getByRole('tab', { name: '大模型', exact: true });
    }

    get globalConfigButton() {
        return this.page.getByRole('button', { name: '全局配置' });
    }

    get viewToggle() {
        return this.page.locator('.page-LLM-application .ant-radio-group');
    }

    get listViewToggle() {
        return this.viewToggle.locator('.ant-radio-button-wrapper').first();
    }

    get cardViewToggle() {
        return this.viewToggle.locator('.ant-radio-button-wrapper').nth(1);
    }

    get addAppCard() {
        return this.page.locator('.add-card-col').filter({ hasText: '添加大模型应用' });
    }

    get addModelCard() {
        return this.page.locator('.add-card-col').filter({ hasText: /^添加大模型$/ });
    }

    get addAppModal() {
        return this.page.locator('.add-llm-application-modal');
    }

    get addModelModal() {
        return this.page.locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal-content').filter({
            has: this.page.locator('label[for="providerModelKey"]'),
        }).first();
    }

    /** 大模型应用列表/表格容器 */
    get appDataTable() {
        return this.page.locator('.ant-tabs-tabpane.ant-tabs-tabpane-active .ant-table').first();
    }

    /** 大模型列表/表格容器 */
    get modelDataTable() {
        return this.page.locator('.ant-tabs-tabpane.ant-tabs-tabpane-active .ant-table').first();
    }

    constructor(private readonly page: Page) {}

    /** 当前激活的 LLM 应用 Tab 面板 */
    private activeListPane() {
        return this.page.locator('.ant-tabs-tabpane.ant-tabs-tabpane-active').first();
    }

    /** 添加弹窗内当前激活的 Tab 面板 */
    activeFormPane(modal: Locator) {
        return modal.locator('.ant-tabs-tabpane-active');
    }

    fieldInActivePane(modal: Locator, fieldId: string) {
        return this.activeFormPane(modal).locator(`#${fieldId}`);
    }

    /** 清空大模型应用弹窗中的应用名称 */
    async clearAppNameField() {
        await this.fieldInActivePane(this.addAppModal, 'appName').clear();
    }

    /** 清空大模型弹窗中的模型名称 */
    async clearModelNameField() {
        await this.fieldInActivePane(this.addModelModal, MODEL_FIELD_IDS.modelName).clear();
    }

    /** 代理/源站地址整块（multi-component-item），内含协议、IP、端口 */
    private addressGroupByProtocolId(modal: Locator, protocolFieldId: string) {
        return this.activeFormPane(modal)
            .locator('.multi-component-item')
            .filter({ has: this.page.locator(`#${protocolFieldId}`) });
    }

    private portInputInAddressGroup(modal: Locator, protocolFieldId: string) {
        return this.addressGroupByProtocolId(modal, protocolFieldId).locator(
            '.ant-input-number-input'
        );
    }

    private async openSelectByFieldId(modal: Locator, fieldId: string) {
        const select = this.fieldInActivePane(modal, fieldId);
        await select.scrollIntoViewIfNeeded();
        await select.locator('.ant-select-selection').click({ timeout: E2E_ACTION_TIMEOUT });
        const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
        await expect(dropdown).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        return dropdown;
    }

    private async selectDropdownOption(optionText: string) {
        const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
        await expect(dropdown).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        const option = dropdown
            .locator('.ant-select-dropdown-menu-item')
            .getByText(optionText, { exact: true });
        await expect(option).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await option.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: E2E_DROPDOWN_CLOSE_TIMEOUT });
    }

    private bindingConflictConfirmModal() {
        return this.page
            .locator('.ant-modal-confirm')
            .filter({ hasText: '应用绑定冲突' })
            .last();
    }

    private async confirmBindingConflict(confirmModal: Locator) {
        const primaryButton = confirmModal
            .locator('.ant-modal-confirm-btns .ant-btn-primary')
            .last();

        await expect(primaryButton).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        try {
            await primaryButton.click({ timeout: E2E_ACTION_TIMEOUT });
        } catch (error) {
            const confirmStillVisible = await confirmModal.isVisible().catch(() => false);
            if (!confirmStillVisible) {
                return;
            }

            const buttonClass = await primaryButton.getAttribute('class').catch(() => '');
            if (!buttonClass?.includes('ant-btn-loading')) {
                throw error;
            }
        }

        await confirmModal.waitFor({ state: 'hidden', timeout: E2E_SAVE_TIMEOUT });
    }

    private async waitForSuccessfulSaveModalClosed(modal: Locator) {
        for (let i = 0; i < 5; i++) {
            const confirmModal = this.bindingConflictConfirmModal();
            const result = await Promise.race([
                modal.waitFor({ state: 'hidden', timeout: E2E_SAVE_TIMEOUT }).then(() => 'closed' as const),
                confirmModal.waitFor({ state: 'visible', timeout: E2E_SAVE_TIMEOUT }).then(() => 'conflict' as const),
            ]);

            if (result === 'closed') {
                await this.waitForActiveListLoaded();
                return;
            }

            await this.confirmBindingConflict(confirmModal);
        }

        await expect(modal).toBeHidden({ timeout: E2E_SAVE_TIMEOUT });
        await this.waitForActiveListLoaded();
    }

    private async selectDropdownOptionWithSearch(
        modal: Locator,
        fieldId: string,
        optionText: string
    ) {
        const dropdown = await this.openSelectByFieldId(modal, fieldId);
        const selectInput = this.fieldInActivePane(modal, fieldId).locator('input').first();
        if (await selectInput.isVisible().catch(() => false)) {
            await selectInput.fill(optionText, { timeout: E2E_ACTION_TIMEOUT });
        }

        const option = dropdown
            .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: optionText })
            .first();
        await expect(option).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await option.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: E2E_DROPDOWN_CLOSE_TIMEOUT });
    }

    private async fillPortInAddressGroup(
        modal: Locator,
        protocolFieldId: string,
        port: number
    ) {
        const portInput = this.portInputInAddressGroup(modal, protocolFieldId);
        await expect(portInput).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await portInput.click({ timeout: E2E_ACTION_TIMEOUT });
        await portInput.fill(String(port), { timeout: E2E_ACTION_TIMEOUT });
    }

    /** 通用地址填写 */
    async fillAddressByFieldIds(
        modal: Locator,
        protocolId: string,
        addressId: string,
        address: LLMAppAddressMock
    ) {
        await this.openSelectByFieldId(modal, protocolId);
        await this.selectDropdownOption(address.protocol);
        await this.fieldInActivePane(modal, addressId).fill(address.host, {
            timeout: E2E_ACTION_TIMEOUT,
        });
        await this.fillPortInAddressGroup(modal, protocolId, address.port);
    }

    /** 通用地址回显断言 */
    async expectAddressValueByFieldIds(
        modal: Locator,
        protocolId: string,
        addressId: string,
        address: LLMAppAddressMock
    ) {
        const protocolSelect = this.fieldInActivePane(modal, protocolId);
        await expect(protocolSelect.locator('.ant-select-selection-selected-value').or(
            protocolSelect.locator('.ant-select-selection-item')
        )).toContainText(address.protocol, { timeout: E2E_ASSERT_TIMEOUT });

        await expect(this.fieldInActivePane(modal, addressId)).toHaveValue(
            address.host,
            { timeout: E2E_ASSERT_TIMEOUT }
        );

        const portInput = this.portInputInAddressGroup(modal, protocolId);
        await expect(portInput).toHaveValue(String(address.port), { timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 等待添加大模型应用弹窗表单渲染完成（平台列表等异步数据） */
    async waitForAddAppFormReady() {
        const modal = this.addAppModal;
        await expect(modal.locator('.t-search-form.hide')).toHaveCount(0, {
            timeout: E2E_ASSERT_TIMEOUT,
        });
        await expect(this.fieldInActivePane(modal, 'appName')).toBeVisible({
            timeout: E2E_ASSERT_TIMEOUT,
        });
        await expect(this.fieldInActivePane(modal, 'appPlatformType')).toBeVisible({
            timeout: E2E_ASSERT_TIMEOUT,
        });
        const dropdown = await this.openSelectByFieldId(modal, 'appPlatformType');
        await expect(dropdown.locator('.ant-select-dropdown-menu-item').first()).toBeVisible({
            timeout: E2E_ASSERT_TIMEOUT,
        });
        await this.page.keyboard.press('Escape');
        await expect(dropdown).toBeHidden({ timeout: E2E_DROPDOWN_CLOSE_TIMEOUT });
    }

    /** 等待添加大模型弹窗表单渲染完成 */
    async waitForAddModelFormReady() {
        const modal = await this.expectAddModelModalVisible();
        await expect(this.fieldInActivePane(modal, MODEL_FIELD_IDS.modelName)).toBeVisible({
            timeout: E2E_ASSERT_TIMEOUT,
        });
        await expect(this.modelProviderSelectInModal().locator('.ant-select-selection').first()).toBeVisible({
            timeout: E2E_ASSERT_TIMEOUT,
        });
    }

    isOnListPage(): boolean {
        const hash = new URL(this.page.url()).hash;
        if (!hash.includes(LLM_APPLICATION_LIST_ROUTE)) {
            return false;
        }
        return !/appId=/i.test(hash);
    }

    async goto() {
        const alreadyOnList = this.isOnListPage();
        if (!alreadyOnList) {
            await this.page.goto(LLMApplicationPage.listUrl);
        }
        await expect(this.pageRoot).toBeVisible({
            timeout: alreadyOnList ? E2E_ASSERT_TIMEOUT : 60_000,
        });
        await this.waitForActiveListLoaded();
    }

    async switchTab(tab: 'app' | 'model') {
        const target = tab === 'app' ? this.tabApp : this.tabModel;
        const isSelected = await target.getAttribute('aria-selected').catch(() => null);
        if (isSelected !== 'true') {
            await target.click({ timeout: E2E_ACTION_TIMEOUT });
        }
        await expect(target).toHaveAttribute('aria-selected', 'true');
        await this.waitForActiveListLoaded();
    }

    async switchToListView() {
        const toggle = this.listViewToggle;
        const isChecked = await toggle.evaluate((el) =>
            el.classList.contains('ant-radio-button-wrapper-checked')
        );
        if (!isChecked) {
            await toggle.click();
        }
        await expect(this.appDataTable).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await this.waitForTablePageLoaded();
    }

    async switchToCardView() {
        const toggle = this.cardViewToggle;
        const isChecked = await toggle.evaluate((el) =>
            el.classList.contains('ant-radio-button-wrapper-checked')
        );
        if (!isChecked) {
            await toggle.click();
        }
        await this.waitForCardPageLoaded();
    }

    async openGlobalConfig() {
        await this.globalConfigButton.click();
        await expect(this.page.locator('.ant-modal')).toBeVisible();
    }

    async openAddAppModal() {
        await this.addAppCard.click();
        await expect(this.addAppModal).toBeVisible();
        await expect(this.addAppModal.getByRole('tab', { name: '基础设置' })).toBeVisible();
        await this.waitForAddAppFormReady();
    }

    async closeAddAppModal() {
        const closeButton = this.addAppModal.locator('.ant-modal-close').first();
        await expect(closeButton).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await closeButton.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(this.addAppModal).toBeHidden({ timeout: E2E_ASSERT_TIMEOUT });
    }

    async dismissOpenModals() {
        for (let i = 0; i < 3; i++) {
            const closeButton = this.page
                .locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal-close')
                .last();
            if (!(await closeButton.isVisible().catch(() => false))) {
                break;
            }
            await closeButton.click({ timeout: E2E_ACTION_TIMEOUT }).catch(async () => {
                await this.page.keyboard.press('Escape');
            });
        }
        await this.page.keyboard.press('Escape').catch(() => undefined);
    }

    async cancelAddAppModal() {
        const cancelButton = this.addAppModal.locator('.ant-modal-footer').getByRole('button').filter({ hasText: /取消|取\s*消/ }).first();
        if (await cancelButton.isVisible().catch(() => false)) {
            await cancelButton.click({ timeout: E2E_ACTION_TIMEOUT });
        } else {
            await this.page.keyboard.press('Escape');
        }
        await expect(this.addAppModal).toBeHidden({ timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 卡片视图中按应用名定位卡片 */
    private appCardByName(appName: string) {
        return this.page.locator('.card-col').filter({
            has: this.page.getByText(appName, { exact: true }),
        }).first();
    }

    /** 列表视图中按应用名定位行 */
    private appRowByName(appName: string) {
        return this.appDataTable.locator('tr.ant-table-row').filter({ hasText: appName }).first();
    }

    /** 在列表视图中跨页查找应用名 */
    private async findAppRowByNameAcrossPages(appName: string): Promise<boolean> {
        await this.switchToListView();
        await this.goToFirstTablePage(E2E_CARD_PAGE_SEARCH_LIMIT);

        const nextButton = this.page.locator('.page-LLM-application .ant-pagination-next').last();
        for (let i = 0; i < E2E_CARD_PAGE_SEARCH_LIMIT; i++) {
            if ((await this.appRowByName(appName).count()) > 0) {
                return true;
            }
            if (!(await nextButton.isVisible().catch(() => false))) {
                return false;
            }
            const className = await nextButton.getAttribute('class');
            if (className?.includes('ant-pagination-disabled')) {
                return false;
            }
            await nextButton.click({ timeout: E2E_ACTION_TIMEOUT });
            await this.waitForTablePageLoaded();
        }
        return false;
    }

    /** 等当前激活 Tab 的异步 loading 结束。 */
    private async waitForActiveListLoaded() {
        const pane = this.activeListPane();
        await expect(pane).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        const visibleSpinner = pane.locator('.ant-spin-spinning, .ant-spin-blur').first();
        if (await visibleSpinner.isVisible().catch(() => false)) {
            await expect(visibleSpinner).toBeHidden({ timeout: E2E_SPINNER_TIMEOUT });
        }
    }

    /** 等表格页渲染出数据行或空状态。 */
    private async waitForTablePageLoaded() {
        await this.waitForActiveListLoaded();
        await expect(
            this.activeListPane()
                .locator('tr.ant-table-row, .ant-empty, .ant-table-placeholder')
                .first()
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 打开卡片右上角操作菜单（编辑 / 删除） */
    async openAppCardActionMenu(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await this.findAppCardByNameAcrossPages(appName);
        const card = this.appCardByName(appName);
        await expect(card).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await card.locator('.anticon-ellipsis').click({ timeout: E2E_ACTION_TIMEOUT });
        const menu = this.page
            .locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu')
            .last();
        await expect(menu).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        return menu;
    }

    private async waitForCardPageLoaded() {
        await this.waitForActiveListLoaded();
        await expect(
            this.activeListPane().locator('.card-col, .add-card-col, .ant-empty').first()
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }

    private async goToFirstTablePage(searchLimit: number) {
        const prevButton = this.page.locator('.page-LLM-application .ant-pagination-prev').last();
        for (let i = 0; i < searchLimit; i++) {
            if (!(await prevButton.isVisible().catch(() => false))) {
                return;
            }
            const className = await prevButton.getAttribute('class');
            if (className?.includes('ant-pagination-disabled')) {
                return;
            }
            await prevButton.click({ timeout: E2E_ACTION_TIMEOUT });
            await this.waitForTablePageLoaded();
        }
    }

    private async goToFirstCardPage() {
        const prevButton = this.page.locator('.page-LLM-application .ant-pagination-prev').last();
        for (let i = 0; i < E2E_CARD_PAGE_SEARCH_LIMIT; i++) {
            if (!(await prevButton.isVisible().catch(() => false))) {
                return;
            }
            const className = await prevButton.getAttribute('class');
            if (className?.includes('ant-pagination-disabled')) {
                return;
            }
            await prevButton.click({ timeout: E2E_ACTION_TIMEOUT });
            await this.waitForCardPageLoaded();
        }
    }

    async findAppCardByNameAcrossPages(appName: string): Promise<boolean> {
        await this.switchToCardView();
        await this.waitForCardPageLoaded();
        await this.goToFirstCardPage();

        const nextButton = this.page.locator('.page-LLM-application .ant-pagination-next').last();
        for (let i = 0; i < E2E_CARD_PAGE_SEARCH_LIMIT; i++) {
            if ((await this.appCardByName(appName).count()) > 0) {
                return true;
            }
            if (!(await nextButton.isVisible().catch(() => false))) {
                return false;
            }
            const className = await nextButton.getAttribute('class');
            if (className?.includes('ant-pagination-disabled')) {
                return false;
            }
            await nextButton.click({ timeout: E2E_ACTION_TIMEOUT });
            await this.waitForCardPageLoaded();
        }
        return false;
    }

    /** 在列表视图中打开应用行的操作菜单（编辑 / 删除） */
    private async openAppRowActionMenu(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await this.findAppRowByNameAcrossPages(appName);
        const row = this.appRowByName(appName);
        await expect(row).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await row.locator('.anticon-ellipsis').click({ timeout: E2E_ACTION_TIMEOUT });
        const menu = this.page
            .locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu')
            .last();
        await expect(menu).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        return menu;
    }

    async openEditAppModal(appName: string) {
        const menu = await this.openAppRowActionMenu(appName);
        await menu.getByText('编辑', { exact: true }).click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(this.addAppModal).toBeVisible();
        await expect(this.addAppModal.getByRole('tab', { name: '基础设置' })).toBeVisible();
        await this.waitForAddAppFormReady();
    }

    /** 打开删除确认框并返回，不点击确认 */
    async openDeleteAppConfirm(appName: string) {
        const menu = await this.openAppRowActionMenu(appName);
        await menu.getByText('删除', { exact: true }).click({ timeout: E2E_ACTION_TIMEOUT });
        const confirmModal = this.page.locator('.ant-modal-confirm');
        await expect(confirmModal).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        return confirmModal;
    }

    /** 取消删除确认 */
    async cancelDeleteAppConfirm(appName: string) {
        const confirmModal = await this.openDeleteAppConfirm(appName);
        const cancelButton = confirmModal.locator('.ant-modal-confirm-btns').getByRole('button').filter({ hasText: /取消|取\s*消/ }).first();
        if (await cancelButton.isVisible().catch(() => false)) {
            await cancelButton.click({ timeout: E2E_ACTION_TIMEOUT });
        } else {
            await this.page.keyboard.press('Escape');
        }
        await expect(confirmModal).toHaveCount(0, { timeout: E2E_ASSERT_TIMEOUT });
    }

    async deleteApp(appName: string) {
        const confirmModal = await this.openDeleteAppConfirm(appName);
        await confirmModal.locator('.ant-btn-primary').click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(confirmModal).toHaveCount(0, { timeout: E2E_ASSERT_TIMEOUT });
        await this.waitForActiveListLoaded();
    }

    async deleteAppIfExists(appName: string) {
        await this.goto();
        await this.switchTab('app');
        if (!(await this.findAppCardByNameAcrossPages(appName))) {
            return;
        }

        await this.deleteApp(appName);
        await this.expectAppAbsentAcrossPages(appName);
    }

    async expectAppAbsentAcrossPages(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await expect
            .poll(
                async () => await this.findAppCardByNameAcrossPages(appName),
                {
                    timeout: 8_000,
                    intervals: [500],
                    message: `大模型应用「${appName}」未从列表中删除`,
                }
            )
            .toBe(false);
    }

    /** 清理同名卡片，保证新增用例可重复执行 */
    async ensureAppAbsent(appName: string) {
        await this.deleteAppIfExists(appName);
    }

    async openKnowledgeBaseFromCard(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await this.findAppCardByNameAcrossPages(appName);
        const card = this.appCardByName(appName);
        await expect(card).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await card.getByRole('link', { name: '知识库' }).click({ timeout: E2E_ACTION_TIMEOUT });
    }

    async openRoleFromCard(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await this.findAppCardByNameAcrossPages(appName);
        const card = this.appCardByName(appName);
        await expect(card).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await card.getByRole('link', { name: '角色' }).click({ timeout: E2E_ACTION_TIMEOUT });
    }

    /** 从应用卡片点击「接口」链接进入详情页的接口 Tab */
    async openInterfaceTabFromCard(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await this.findAppCardByNameAcrossPages(appName);
        const card = this.appCardByName(appName);
        await expect(card).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await card.getByRole('link', { name: '接口' }).click({ timeout: E2E_ACTION_TIMEOUT });
    }

    /**
     * 点击卡片「代理地址」后的 URL（target="_blank"），返回新打开的标签页。
     * 先跨页定位到含该卡片的页（与 openKnowledgeBaseFromCard 一致），否则应用一多
     * （KEEP 模式累积）卡片视图停在末页时，单页 appCardByName 会找不到首页的新应用。
     */
    async openProxyUrlFromCard(appName: string) {
        await this.findAppCardByNameAcrossPages(appName);
        const card = this.appCardByName(appName);
        await expect(card).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        const proxyLink = card
            .locator('p')
            .filter({ hasText: '代理地址' })
            .locator('a[href]')
            .first();
        await expect(proxyLink).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        const [proxyPage] = await Promise.all([
            this.page.context().waitForEvent('page'),
            proxyLink.click({ timeout: E2E_ACTION_TIMEOUT }),
        ]);
        await proxyPage.waitForLoadState('domcontentloaded');
        return proxyPage;
    }

    async fillAddAppBasicSettings(
        basic: LLMAppBasicFormMock,
        options?: { strategyTemplateName?: string }
    ) {
        const modal = this.addAppModal;

        await this.fieldInActivePane(modal, 'appName').fill(basic.appName, {
            timeout: E2E_ACTION_TIMEOUT,
        });

        await this.openSelectByFieldId(modal, 'appPlatformType');
        await this.selectDropdownOption(basic.appPlatformName);

        if (options?.strategyTemplateName) {
            await this.selectStrategyTemplateByName(options.strategyTemplateName);
        }

        await this.fillAddressByFieldIds(modal, 'proxyAddressProtocol', 'proxyAddress', basic.proxy);
        await this.fillAddressByFieldIds(modal, 'targetAddressProtocol', 'targetAddress', basic.target);

        await this.openSelectByFieldId(modal, 'balance');
        await this.selectDropdownOption(basic.balance);

        const wsSwitch = this.fieldInActivePane(modal, 'websocketEnable');
        const isChecked = await wsSwitch.evaluate((el) =>
            el.classList.contains('ant-switch-checked')
        );
        if (basic.websocketEnable !== isChecked) {
            await wsSwitch.click({ timeout: E2E_ACTION_TIMEOUT });
        }
    }

    async switchAddFormTab(tabName: '基础设置' | '高级设置') {
        await this.addAppModal.getByRole('tab', { name: tabName }).click();
        await expect(this.activeFormPane(this.addAppModal)).toBeVisible();
    }

    async fillAddAppAdvancedSettings(advanced: LLMAppAdvancedFormMock) {
        await this.fieldInActivePane(this.addAppModal, 'host').fill(advanced.host, {
            timeout: E2E_ACTION_TIMEOUT,
        });
    }

    async saveAddAppForm() {
        await this.addAppModal.locator('.ant-modal-footer .ant-btn-primary').click({
            timeout: E2E_ACTION_TIMEOUT,
        });
    }

    async saveAddAppFormAndWaitForApp(appName: string) {
        const modal = this.addAppModal;
        await this.saveAddAppForm();
        await this.waitForSuccessfulSaveModalClosed(modal);
        await this.expectAppVisible(appName);
    }

    /** 在大模型应用弹窗中按名称选择策略模板 */
    async selectStrategyTemplateByName(templateName: string) {
        await this.selectDropdownOptionWithSearch(
            this.addAppModal,
            'strategyTemplateId',
            templateName
        );
    }

    /** 断言大模型应用弹窗中策略模板已选值 */
    async expectStrategyTemplateValue(templateName: string) {
        const select = this.fieldInActivePane(this.addAppModal, 'strategyTemplateId');
        await expect(select.locator('.ant-select-selection-selected-value').or(
            select.locator('.ant-select-selection-item')
        )).toContainText(templateName, { timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 在大模型应用弹窗中清空策略模板绑定（若页面支持） */
    async clearStrategyTemplateInAppForm(): Promise<boolean> {
        const select = this.fieldInActivePane(this.addAppModal, 'strategyTemplateId');
        const clearIcon = select.locator('.ant-select-selection__clear, .anticon-close-circle').first();
        if (!(await clearIcon.isVisible().catch(() => false))) {
            return false;
        }
        await clearIcon.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(select.locator('.ant-select-selection__placeholder').or(
            select.locator('.ant-select-selection-selected-value')
        )).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        return true;
    }

    async expectAddAppBasicSettingsValue(basic: LLMAppBasicFormMock) {
        const modal = this.addAppModal;
        await expect(this.fieldInActivePane(modal, 'appName')).toHaveValue(
            basic.appName,
            { timeout: E2E_ASSERT_TIMEOUT }
        );

        const platformSelect = this.fieldInActivePane(modal, 'appPlatformType');
        await expect(platformSelect.locator('.ant-select-selection-selected-value').or(
            platformSelect.locator('.ant-select-selection-item')
        )).toContainText(basic.appPlatformName, { timeout: E2E_ASSERT_TIMEOUT });

        await this.expectAddressValueByFieldIds(modal, 'proxyAddressProtocol', 'proxyAddress', basic.proxy);
        await this.expectAddressValueByFieldIds(modal, 'targetAddressProtocol', 'targetAddress', basic.target);

        const balanceSelect = this.fieldInActivePane(modal, 'balance');
        await expect(balanceSelect.locator('.ant-select-selection-selected-value').or(
            balanceSelect.locator('.ant-select-selection-item')
        )).toContainText(basic.balance, { timeout: E2E_ASSERT_TIMEOUT });
    }

    async expectAddAppAdvancedSettingsValue(advanced: LLMAppAdvancedFormMock) {
        await expect(this.fieldInActivePane(this.addAppModal, 'host')).toHaveValue(
            advanced.host,
            { timeout: E2E_ASSERT_TIMEOUT }
        );
    }

    async expectAppVisible(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await expect
            .poll(
                async () => this.findAppCardByNameAcrossPages(appName),
                {
                    timeout: E2E_ASSERT_TIMEOUT,
                    intervals: [200],
                    message: `大模型应用「${appName}」未在卡片视图中找到`,
                }
            )
            .toBe(true);
    }

    async expectAppVisibleInListView(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await this.switchToListView();
        const row = this.appDataTable.locator('tr.ant-table-row').filter({ hasText: appName }).first();
        await expect(row).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 断言卡片视图和列表视图展示一致的应用名和主要地址信息 */
    async expectAppConsistentAcrossViews(appName: string, proxyAddress: string, targetAddress: string) {
        await this.goto();
        await this.switchTab('app');
        await this.switchToCardView();
        const card = this.appCardByName(appName);
        await expect(card).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await expect(card.locator('p').filter({ hasText: proxyAddress }).first()).toBeVisible({
            timeout: E2E_ASSERT_TIMEOUT,
        });
        await expect(card.locator('p').filter({ hasText: targetAddress }).first()).toBeVisible({
            timeout: E2E_ASSERT_TIMEOUT,
        });

        await this.switchToListView();
        const row = this.appDataTable.locator('tr.ant-table-row').filter({ hasText: appName }).first();
        await expect(row).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await expect(row).toContainText(proxyAddress, { timeout: E2E_ASSERT_TIMEOUT });
        await expect(row).toContainText(targetAddress, { timeout: E2E_ASSERT_TIMEOUT });
    }

    async expectAppProtectionEnabled(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await this.switchToCardView();
        await this.findAppCardByNameAcrossPages(appName);
        const card = this.appCardByName(appName);
        await expect(card).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        const switchControl = card.locator('.ant-switch').first();
        await expect(switchControl).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await expect(switchControl).toHaveClass(/ant-switch-checked/, {
            timeout: E2E_ASSERT_TIMEOUT,
        });
    }

    async expectAppAbsentInCardAndListView(appName: string) {
        await this.goto();
        await this.switchTab('app');
        await expect
            .poll(async () => this.findAppCardByNameAcrossPages(appName), {
                timeout: 8_000,
                intervals: [500],
                message: `大模型应用「${appName}」未从卡片视图中删除`,
            })
            .toBe(false);

        await this.switchToListView();
        await expect
            .poll(async () => this.findAppRowByNameAcrossPages(appName), {
                timeout: 8_000,
                intervals: [500],
                message: `大模型应用「${appName}」未从列表视图中删除`,
            })
            .toBe(false);
    }

    async createAppWithStrategyTemplate(
        form: AddLLMAppFormMock,
        strategyTemplateName: string
    ) {
        await this.switchToCardView();
        await expect(this.addAppCard).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await this.openAddAppModal();
        await this.fillAddAppBasicSettings(form.basic, { strategyTemplateName });
        await this.switchAddFormTab('高级设置');
        await this.fillAddAppAdvancedSettings(form.advanced);
        await this.saveAddAppFormAndWaitForApp(form.basic.appName);
    }

    /** 创建不绑定策略模板的大模型应用（05 独立套件使用） */
    async createApp(form: AddLLMAppFormMock) {
        await this.switchToCardView();
        await expect(this.addAppCard).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await this.openAddAppModal();
        await this.fillAddAppBasicSettings(form.basic);
        await this.switchAddFormTab('高级设置');
        await this.fillAddAppAdvancedSettings(form.advanced);
        await this.saveAddAppFormAndWaitForApp(form.basic.appName);
    }

    /** 断言大模型应用保存失败后弹窗仍打开且关键字段保留 */
    async expectSaveAppFailedAndKeepInput(appName: string) {
        await expect(this.addAppModal).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await expect(this.fieldInActivePane(this.addAppModal, 'appName')).toHaveValue(
            appName,
            { timeout: E2E_ASSERT_TIMEOUT }
        );
    }

    // ==================== 大模型 Tab ====================

    async openAddModelModal() {
        await this.switchTab('model');
        if (!(await this.addModelCard.isVisible().catch(() => false))) {
            await this.switchToCardView();
        }
        await expect(this.addModelCard).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await this.addModelCard.click();
        await this.expectAddModelModalVisible();
        await this.waitForAddModelFormReady();
    }

    async expectAddModelModalVisible() {
        await expect(this.page.locator('#appName')).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        return this.addModelModal;
    }

    async closeAddModelModal() {
        const closeButton = this.addModelModal.locator('.ant-modal-close').first();
        await expect(closeButton).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await closeButton.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(this.addModelModal).toBeHidden({ timeout: E2E_ASSERT_TIMEOUT });
    }

    async cancelAddModelModal() {
        const cancelButton = this.addModelModal.locator('.ant-modal-footer').getByRole('button').filter({ hasText: /取消|取\s*消/ }).first();
        if (await cancelButton.isVisible().catch(() => false)) {
            await cancelButton.click({ timeout: E2E_ACTION_TIMEOUT });
        } else {
            await this.page.keyboard.press('Escape');
        }
        await expect(this.addModelModal).toBeHidden({ timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 大模型弹窗中模型供应商字段（该 select 无 id，需通过 label 定位） */
    private modelProviderSelectInModal() {
        return this.addModelModal
            .locator('.ant-form-item')
            .filter({ has: this.page.locator('label[for="providerModelKey"]') })
            .locator('.ant-select')
            .first();
    }

    /** 检测当前环境是否提供大模型供应商选项（如 OLLAMA/deepseek-r1:7b） */
    async isModelProviderAvailable(): Promise<boolean> {
        await this.goto();
        await this.switchTab('model');
        await this.switchToCardView();
        await expect(this.addModelCard).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await this.addModelCard.click();
        await this.expectAddModelModalVisible();

        const select = this.modelProviderSelectInModal();
        await select.scrollIntoViewIfNeeded();
        await select.locator('.ant-select-selection').first().click({ timeout: E2E_ACTION_TIMEOUT });

        const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
        try {
            // 等待下拉框渲染，并确认有树形选项
            await expect(dropdown).toBeVisible({ timeout: 5_000 });
            const anyNode = dropdown.locator('.ant-select-tree-node-content-wrapper').first();
            await expect(anyNode).toBeVisible({ timeout: 5_000 });
        } catch {
            await this.page.keyboard.press('Escape');
            await this.cancelAddModelModal();
            return false;
        }

        await this.page.keyboard.press('Escape');
        await this.cancelAddModelModal();
        return true;
    }

    /** 按 providerModelKey 选择模型供应商，如 OLLAMA/deepseek-r1:7b */
    async selectModelProviderByKey(providerModelKey: string) {
        const [provider, model] = providerModelKey.split('/');
        const select = this.modelProviderSelectInModal();

        await select.scrollIntoViewIfNeeded();
        await select.locator('.ant-select-selection').first().click({ timeout: E2E_ACTION_TIMEOUT });
        const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
        await expect(dropdown).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });

        // 页面使用的是 TreeSelect，先展开供应商节点（如果还没展开），再点击模型叶子节点
        const providerNode = dropdown
            .locator('.ant-select-tree-node-content-wrapper')
            .filter({ hasText: provider })
            .first();
        const modelNode = dropdown
            .locator('.ant-select-tree-node-content-wrapper')
            .filter({ hasText: model })
            .first();

        if (!(await modelNode.isVisible().catch(() => false))) {
            await providerNode.click({ timeout: E2E_ACTION_TIMEOUT });
        }
        await expect(modelNode).toBeVisible({
            timeout: 8_000,
        });
        await modelNode.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: E2E_DROPDOWN_CLOSE_TIMEOUT });
    }

    /** 断言大模型弹窗中模型供应商已选值包含 model */
    async expectModelProviderValue(providerModelKey: string) {
        const [, model] = providerModelKey.split('/');
        const select = this.modelProviderSelectInModal();
        const selectedValue = select.locator('.ant-select-selection-selected-value').or(
            select.locator('.ant-select-selection-item')
        );
        await expect(selectedValue).toContainText(model, { timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 在大模型弹窗中按名称选择策略模板 */
    async selectStrategyTemplateForModel(templateName: string) {
        await this.selectDropdownOptionWithSearch(
            this.addModelModal,
            MODEL_FIELD_IDS.strategyTemplateId,
            templateName
        );
    }

    /** 在大模型弹窗中清空策略模板绑定（若页面支持） */
    async clearStrategyTemplateInModelForm(): Promise<boolean> {
        const select = this.fieldInActivePane(this.addModelModal, MODEL_FIELD_IDS.strategyTemplateId);
        const clearIcon = select.locator('.ant-select-selection__clear, .anticon-close-circle').first();
        if (!(await clearIcon.isVisible().catch(() => false))) {
            return false;
        }
        await clearIcon.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(select.locator('.ant-select-selection__placeholder').or(
            select.locator('.ant-select-selection-selected-value')
        )).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        return true;
    }

    async fillAddModelBasicSettings(
        basic: LLMModelBasicFormMock,
        options?: { strategyTemplateName?: string }
    ) {
        const modal = this.addModelModal;

        await this.fieldInActivePane(modal, MODEL_FIELD_IDS.modelName).fill(basic.modelName, {
            timeout: E2E_ACTION_TIMEOUT,
        });

        await this.selectModelProviderByKey(basic.providerModelKey);

        if (options?.strategyTemplateName) {
            await this.selectStrategyTemplateForModel(options.strategyTemplateName);
        }

        await this.fillAddressByFieldIds(
            modal,
            MODEL_FIELD_IDS.proxyAddressProtocol,
            MODEL_FIELD_IDS.proxyAddress,
            basic.proxy
        );
        await this.fillAddressByFieldIds(
            modal,
            MODEL_FIELD_IDS.targetAddressProtocol,
            MODEL_FIELD_IDS.targetAddress,
            basic.target
        );

        await this.openSelectByFieldId(modal, MODEL_FIELD_IDS.balance);
        await this.selectDropdownOption(basic.balance);

        const wsSwitch = this.fieldInActivePane(modal, MODEL_FIELD_IDS.websocketEnable);
        const isChecked = await wsSwitch.evaluate((el) =>
            el.classList.contains('ant-switch-checked')
        );
        if (basic.websocketEnable !== isChecked) {
            await wsSwitch.click({ timeout: E2E_ACTION_TIMEOUT });
        }
    }

    async saveAddModelForm() {
        await this.addModelModal.locator('.ant-modal-footer .ant-btn-primary').click({
            timeout: E2E_ACTION_TIMEOUT,
        });
    }

    async saveAddModelFormAndWaitForModel(modelName: string) {
        const modal = this.addModelModal;
        await this.saveAddModelForm();
        await this.waitForSuccessfulSaveModalClosed(modal);
        await this.expectModelVisible(modelName);
    }

    /** 大模型列表中按模型名定位行 */
    private modelRowByName(modelName: string) {
        return this.activeListPane()
            .locator('tr.ant-table-row')
            .filter({ hasText: modelName })
            .first();
    }

    /** 大模型列表主表体行（不含右侧固定操作列） */
    private modelRowInScrollBody(modelName: string) {
        return this.activeListPane()
            .locator('.ant-table-body .ant-table-tbody > tr.ant-table-row, .ant-table-tbody > tr.ant-table-row')
            .filter({ hasText: modelName })
            .first();
    }

    private async modelFixedRowByName(modelName: string): Promise<Locator | null> {
        const scrollRow = this.modelRowInScrollBody(modelName);
        if (!(await scrollRow.isVisible().catch(() => false))) {
            return null;
        }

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
            return null;
        }

        let fixedRows = this.activeListPane()
            .locator('.ant-table-fixed-right .ant-table-tbody > tr.ant-table-row');
        if ((await fixedRows.count()) === 0) {
            fixedRows = this.activeListPane()
                .locator('.ant-table-fixed-right .ant-table-tbody > tr');
        }
        if ((await fixedRows.count()) <= rowIndex) {
            return null;
        }
        return fixedRows.nth(rowIndex);
    }

    private async scrollModelTableToActionColumn() {
        const tableBody = this.activeListPane().locator('.ant-table-body').first();
        if (!(await tableBody.isVisible().catch(() => false))) {
            return;
        }
        await tableBody.evaluate((element: HTMLElement) => {
            element.scrollLeft = element.scrollWidth;
        });
    }

    private async findModelRowByNameAcrossPages(modelName: string): Promise<boolean> {
        await this.switchToListView();
        await this.goToFirstTablePage(E2E_MODEL_PAGE_SEARCH_LIMIT);

        const nextButton = this.page.locator('.page-LLM-application .ant-pagination-next').last();
        for (let i = 0; i < E2E_MODEL_PAGE_SEARCH_LIMIT; i++) {
            if ((await this.modelRowInScrollBody(modelName).count()) > 0) {
                return true;
            }
            if (!(await nextButton.isVisible().catch(() => false))) {
                return false;
            }
            const className = await nextButton.getAttribute('class');
            if (className?.includes('ant-pagination-disabled')) {
                return false;
            }
            await nextButton.click({ timeout: E2E_ACTION_TIMEOUT });
            await this.waitForTablePageLoaded();
        }
        return false;
    }

    private async modelRowActionLink(
        modelName: string,
        actionText: '编辑' | '删除'
    ): Promise<Locator | null> {
        if (!(await this.findModelRowByNameAcrossPages(modelName))) {
            throw new Error(`大模型「${modelName}」未在列表视图中找到，无法执行「${actionText}」`);
        }

        const fixedRow = await this.modelFixedRowByName(modelName);
        const candidates: Locator[] = [];
        if (fixedRow) {
            candidates.push(fixedRow.locator('a').filter({ hasText: actionText }).first());
        }
        candidates.push(
            this.modelRowInScrollBody(modelName).locator('a').filter({ hasText: actionText }).first(),
            this.modelRowByName(modelName).locator('a').filter({ hasText: actionText }).first()
        );

        for (const candidate of candidates) {
            if ((await candidate.count()) === 0) {
                continue;
            }
            await candidate.scrollIntoViewIfNeeded().catch(() => undefined);
            if (await candidate.isVisible().catch(() => false)) {
                return candidate;
            }
        }

        await this.scrollModelTableToActionColumn();
        for (const candidate of candidates) {
            if ((await candidate.count()) === 0) {
                continue;
            }
            await candidate.scrollIntoViewIfNeeded().catch(() => undefined);
            if (await candidate.isVisible().catch(() => false)) {
                return candidate;
            }
        }

        return null;
    }

    private async openModelRowActionMenu(modelName: string) {
        if (!(await this.findModelRowByNameAcrossPages(modelName))) {
            throw new Error(`大模型「${modelName}」未在列表视图中找到，无法打开操作菜单`);
        }

        const fixedRow = await this.modelFixedRowByName(modelName);
        const candidates: Locator[] = [];
        if (fixedRow) {
            candidates.push(
                fixedRow.locator('.anticon-ellipsis, .anticon-more, .ant-dropdown-trigger').first()
            );
        }
        candidates.push(
            this.modelRowInScrollBody(modelName)
                .locator('.anticon-ellipsis, .anticon-more, .ant-dropdown-trigger')
                .first(),
            this.modelRowByName(modelName)
                .locator('.anticon-ellipsis, .anticon-more, .ant-dropdown-trigger')
                .first()
        );

        for (let round = 0; round < 2; round++) {
            for (const candidate of candidates) {
                if ((await candidate.count()) === 0) {
                    continue;
                }
                await candidate.scrollIntoViewIfNeeded().catch(() => undefined);
                if (!(await candidate.isVisible().catch(() => false))) {
                    continue;
                }

                await candidate.click({ timeout: E2E_ACTION_TIMEOUT });
                const menu = this.page
                    .locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu')
                    .last();
                await expect(menu).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
                return menu;
            }
            await this.scrollModelTableToActionColumn();
        }

        throw new Error(`大模型「${modelName}」列表行未找到操作菜单入口`);
    }

    private async clickModelRowAction(modelName: string, actionText: '编辑' | '删除') {
        const actionLink = await this.modelRowActionLink(modelName, actionText);
        if (actionLink) {
            await actionLink.click({ timeout: E2E_ACTION_TIMEOUT });
            return;
        }

        const menu = await this.openModelRowActionMenu(modelName);
        await menu.getByText(actionText, { exact: true }).click({ timeout: E2E_ACTION_TIMEOUT });
    }

    async openEditModelModal(modelName: string) {
        await this.goto();
        await this.switchTab('model');
        await this.clickModelRowAction(modelName, '编辑');
        await this.expectAddModelModalVisible();
        await this.waitForAddModelFormReady();
    }

    async deleteModel(modelName: string) {
        await this.goto();
        await this.switchTab('model');
        await this.clickModelRowAction(modelName, '删除');

        const confirmModal = this.page.locator('.ant-modal-confirm');
        await expect(confirmModal).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await confirmModal.locator('.ant-btn-primary').click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(confirmModal).toHaveCount(0, { timeout: E2E_ASSERT_TIMEOUT });
        await this.waitForActiveListLoaded();
    }

    async deleteModelIfExists(modelName: string) {
        await this.goto();
        await this.switchTab('model');
        if (!(await this.findModelRowByNameAcrossPages(modelName))) {
            return;
        }

        await this.deleteModel(modelName);
        await this.expectModelAbsentAcrossPages(modelName);
    }

    async ensureModelAbsent(modelName: string) {
        await this.deleteModelIfExists(modelName);
    }

    async expectModelVisible(modelName: string) {
        await this.goto();
        await this.switchTab('model');
        await expect
            .poll(
                async () => this.findModelRowByNameAcrossPages(modelName),
                {
                    timeout: E2E_ASSERT_TIMEOUT,
                    intervals: [200],
                    message: `大模型「${modelName}」未在列表视图中找到`,
                }
            )
            .toBe(true);
    }

    async expectModelAbsentAcrossPages(modelName: string) {
        await this.goto();
        await this.switchTab('model');
        await expect
            .poll(
                async () => await this.findModelRowByNameAcrossPages(modelName),
                {
                    timeout: 8_000,
                    intervals: [500],
                    message: `大模型「${modelName}」未从列表中删除`,
                }
            )
            .toBe(false);
    }

    /** 断言大模型弹窗回填值 */
    async expectAddModelBasicSettingsValue(basic: LLMModelBasicFormMock) {
        const modal = this.addModelModal;
        await expect(this.fieldInActivePane(modal, MODEL_FIELD_IDS.modelName)).toHaveValue(
            basic.modelName,
            { timeout: E2E_ASSERT_TIMEOUT }
        );

        await this.expectModelProviderValue(basic.providerModelKey);

        await this.expectAddressValueByFieldIds(
            modal,
            MODEL_FIELD_IDS.proxyAddressProtocol,
            MODEL_FIELD_IDS.proxyAddress,
            basic.proxy
        );
        await this.expectAddressValueByFieldIds(
            modal,
            MODEL_FIELD_IDS.targetAddressProtocol,
            MODEL_FIELD_IDS.targetAddress,
            basic.target
        );

        const balanceSelect = this.fieldInActivePane(modal, MODEL_FIELD_IDS.balance);
        await expect(balanceSelect.locator('.ant-select-selection-selected-value').or(
            balanceSelect.locator('.ant-select-selection-item')
        )).toContainText(basic.balance, { timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 断言大模型保存失败后弹窗仍打开且关键字段保留 */
    async expectSaveModelFailedAndKeepInput(modelName: string) {
        await expect(this.addModelModal).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await expect(this.fieldInActivePane(this.addModelModal, MODEL_FIELD_IDS.modelName)).toHaveValue(
            modelName,
            { timeout: E2E_ASSERT_TIMEOUT }
        );
    }

    async createModelWithStrategyTemplate(
        form: AddLLMModelFormMock,
        strategyTemplateName: string
    ) {
        await this.switchTab('model');
        await this.switchToCardView();
        await expect(this.addModelCard).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await this.openAddModelModal();
        await this.fillAddModelBasicSettings(form.basic, { strategyTemplateName });
        await this.saveAddModelFormAndWaitForModel(form.basic.modelName);
    }

    async createModel(form: AddLLMModelFormMock) {
        await this.switchTab('model');
        await this.switchToCardView();
        await expect(this.addModelCard).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await this.openAddModelModal();
        await this.fillAddModelBasicSettings(form.basic);
        await this.saveAddModelFormAndWaitForModel(form.basic.modelName);
    }

    /** 断言大模型列表为空状态 */
    async expectModelEmptyState() {
        await expect(
            this.pageRoot.locator('.ant-empty, .ant-empty-description, .ant-table-placeholder').first()
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }
}
