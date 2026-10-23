/**
 * 应用管理单操作（动作层；定位器见 app.page.ts 实体）。
 * 供 spec 用例与 routes 测试路线复用。
 * 原始记录：raw/application/application-add-delete.ts + pages/llm-application.page.ts 应用侧方法。
 */
import { expect, type Locator, type Page } from '@playwright/test';
import {
    createKnowledgeBaseLLMAppMock,
    type AddLLMAppFormMock,
    type LLMAppAddressMock,
} from '../../data/llm-application.mock';
import {
    LLM_APPLICATION_LIST_ROUTE,
    LLM_APPLICATION_LIST_URL,
    LLMApplicationPageEntity,
} from './app.page';
import { LLMApplicationDetailPage } from '../_shared/pages/llm-application-detail.page';
import { LLMApplicationPage } from '../_shared/pages/llm-application.page';

/** 与 playwright.config 中 expect / action 超时对齐，便于快速失败 */
const E2E_ASSERT_TIMEOUT = 5_000;
const E2E_ACTION_TIMEOUT = 6_000;
const E2E_DROPDOWN_CLOSE_TIMEOUT = 2_000;
const E2E_SPINNER_TIMEOUT = 8_000;
const E2E_SAVE_TIMEOUT = 15_000;
const E2E_CARD_PAGE_SEARCH_LIMIT = 20;

// ==================== 页面级动作（内部 helper） ====================

function isOnListPage(page: Page): boolean {
    const hash = new URL(page.url()).hash;
    if (!hash.includes(LLM_APPLICATION_LIST_ROUTE)) {
        return false;
    }
    return !/appId=/i.test(hash);
}

/** 等当前激活 Tab 的异步 loading 结束。 */
async function waitForActiveListLoaded(page: Page, entity: LLMApplicationPageEntity) {
    const pane = entity.activeListPane();
    await expect(pane).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    const visibleSpinner = pane.locator('.ant-spin-spinning, .ant-spin-blur').first();
    if (await visibleSpinner.isVisible().catch(() => false)) {
        await expect(visibleSpinner).toBeHidden({ timeout: E2E_SPINNER_TIMEOUT });
    }
}

/** 等表格页渲染出数据行或空状态。 */
async function waitForTablePageLoaded(page: Page, entity: LLMApplicationPageEntity) {
    await waitForActiveListLoaded(page, entity);
    await expect(
        entity.activeListPane().locator('tr.ant-table-row, .ant-empty, .ant-table-placeholder').first()
    ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
}

interface AppTreeNode {
    id?: string | number;
    name?: string;
    appName?: string;
    children?: AppTreeNode[];
    childList?: AppTreeNode[];
}

function findAppIdInTree(tree: AppTreeNode | AppTreeNode[], appName: string): string | null {
    const nodes = Array.isArray(tree) ? tree : [tree];
    for (const node of nodes) {
        const nodeName = node.name ?? node.appName;
        if (nodeName === appName && node.id !== undefined && node.id !== null) {
            return String(node.id);
        }
        const childId = findAppIdInTree(
            [...(node.children ?? []), ...(node.childList ?? [])],
            appName
        );
        if (childId) {
            return childId;
        }
    }
    return null;
}

/** 从应用树接口查询应用 ID，用于直接构造详情页 URL。 */
async function fetchAppIdByName(page: Page, appName: string): Promise<string> {
    const endpoints = ['/adg/app/app_tree', '/ada/app/app_tree'];
    for (const endpoint of endpoints) {
        const response = await page.request.get(endpoint).catch((err) => {
            console.log(`[fetchAppIdByName] ${endpoint} 请求失败:`, err);
            return null;
        });
        if (!response || !response.ok()) continue;
        const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        console.log(`[fetchAppIdByName] ${endpoint} 响应:`, JSON.stringify(json).slice(0, 500));
        const tree =
            (json?.data as AppTreeNode | AppTreeNode[]) ??
            (json?.rows as AppTreeNode | AppTreeNode[]) ??
            (json as AppTreeNode | AppTreeNode[]);
        const appId = findAppIdInTree(tree, appName);
        if (appId) {
            return appId;
        }
    }
    throw new Error(`应用树接口未找到大模型应用「${appName}」`);
}

/** 直接进入 LLM 应用详情页的「接口」Tab（通过应用卡片点击「接口」链接） */
export async function openLLMApplicationDetailByName(page: Page, appName: string) {
    const listPage = new LLMApplicationPage(page);
    await listPage.openInterfaceTabFromCard(appName);

    const detailPage = new LLMApplicationDetailPage(page);
    await detailPage.expectLoaded();
}

async function waitForCardPageLoaded(page: Page, entity: LLMApplicationPageEntity) {
    await waitForActiveListLoaded(page, entity);
    await expect(
        entity.activeListPane().locator('.card-col, .add-card-col, .ant-empty').first()
    ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
}

async function gotoAppList(page: Page, entity: LLMApplicationPageEntity) {
    const alreadyOnList = isOnListPage(page);
    if (!alreadyOnList) {
        await page.goto(LLM_APPLICATION_LIST_URL);
    }
    await expect(entity.pageRoot).toBeVisible({ timeout: alreadyOnList ? E2E_ASSERT_TIMEOUT : 60_000 });
    await waitForActiveListLoaded(page, entity);
}

async function switchToListView(page: Page, entity: LLMApplicationPageEntity) {
    const toggle = entity.listViewToggle;
    const isChecked = await toggle.evaluate((el) =>
        el.classList.contains('ant-radio-button-wrapper-checked')
    );
    if (!isChecked) {
        await toggle.click();
    }
    await expect(entity.appDataTable).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    await waitForTablePageLoaded(page, entity);
}

async function switchToCardView(page: Page, entity: LLMApplicationPageEntity) {
    const toggle = entity.cardViewToggle;
    const isChecked = await toggle.evaluate((el) =>
        el.classList.contains('ant-radio-button-wrapper-checked')
    );
    if (!isChecked) {
        await toggle.click();
    }
    await waitForCardPageLoaded(page, entity);
}

async function goToFirstCardPage(page: Page, entity: LLMApplicationPageEntity) {
    const prevButton = entity.paginationPrev;
    for (let i = 0; i < E2E_CARD_PAGE_SEARCH_LIMIT; i++) {
        if (!(await prevButton.isVisible().catch(() => false))) {
            return;
        }
        const className = await prevButton.getAttribute('class');
        if (className?.includes('ant-pagination-disabled')) {
            return;
        }
        await prevButton.click({ timeout: E2E_ACTION_TIMEOUT });
        await waitForCardPageLoaded(page, entity);
    }
}

async function goToFirstTablePage(page: Page, entity: LLMApplicationPageEntity) {
    const prevButton = entity.paginationPrev;
    for (let i = 0; i < E2E_CARD_PAGE_SEARCH_LIMIT; i++) {
        if (!(await prevButton.isVisible().catch(() => false))) {
            return;
        }
        const className = await prevButton.getAttribute('class');
        if (className?.includes('ant-pagination-disabled')) {
            return;
        }
        await prevButton.click({ timeout: E2E_ACTION_TIMEOUT });
        await waitForTablePageLoaded(page, entity);
    }
}

/** 在卡片视图中跨页查找应用名 */
async function findAppCardByNameAcrossPages(
    page: Page,
    entity: LLMApplicationPageEntity,
    appName: string
): Promise<boolean> {
    await switchToCardView(page, entity);
    await waitForCardPageLoaded(page, entity);
    await goToFirstCardPage(page, entity);

    const nextButton = entity.paginationNext;
    for (let i = 0; i < E2E_CARD_PAGE_SEARCH_LIMIT; i++) {
        if ((await entity.appCardByName(appName).count()) > 0) {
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
        await waitForCardPageLoaded(page, entity);
    }
    return false;
}

/** 在列表视图中跨页查找应用名 */
async function findAppRowByNameAcrossPages(
    page: Page,
    entity: LLMApplicationPageEntity,
    appName: string
): Promise<boolean> {
    await switchToListView(page, entity);
    await goToFirstTablePage(page, entity);

    const nextButton = entity.paginationNext;
    for (let i = 0; i < E2E_CARD_PAGE_SEARCH_LIMIT; i++) {
        if ((await entity.appRowByName(appName).count()) > 0) {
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
        await waitForTablePageLoaded(page, entity);
    }
    return false;
}

async function expectAppVisible(page: Page, entity: LLMApplicationPageEntity, appName: string) {
    await gotoAppList(page, entity);
    await expect
        .poll(async () => findAppCardByNameAcrossPages(page, entity, appName), {
            timeout: E2E_ASSERT_TIMEOUT,
            intervals: [200],
            message: `大模型应用「${appName}」未在卡片视图中找到`,
        })
        .toBe(true);
}

async function expectAppAbsentAcrossPages(page: Page, entity: LLMApplicationPageEntity, appName: string) {
    await gotoAppList(page, entity);
    await expect
        .poll(async () => findAppCardByNameAcrossPages(page, entity, appName), {
            timeout: 8_000,
            intervals: [500],
            message: `大模型应用「${appName}」未从列表中删除`,
        })
        .toBe(false);
}

// ==================== 弹窗表单动作（内部 helper） ====================

async function openSelectByFieldId(page: Page, entity: LLMApplicationPageEntity, modal: Locator, fieldId: string) {
    const select = entity.fieldInActivePane(modal, fieldId);
    await select.scrollIntoViewIfNeeded();
    await select.locator('.ant-select-selection').click({ timeout: E2E_ACTION_TIMEOUT });
    const dropdown = entity.visibleDropdown();
    await expect(dropdown).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    return dropdown;
}

async function selectDropdownOption(page: Page, entity: LLMApplicationPageEntity, optionText: string) {
    const dropdown = entity.visibleDropdown();
    await expect(dropdown).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    const option = dropdown
        .locator('.ant-select-dropdown-menu-item')
        .getByText(optionText, { exact: true });
    await expect(option).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    await option.click({ timeout: E2E_ACTION_TIMEOUT });
    await expect(dropdown).toBeHidden({ timeout: E2E_DROPDOWN_CLOSE_TIMEOUT });
}

async function selectDropdownOptionWithSearch(
    page: Page,
    entity: LLMApplicationPageEntity,
    modal: Locator,
    fieldId: string,
    optionText: string
) {
    const dropdown = await openSelectByFieldId(page, entity, modal, fieldId);
    const selectInput = entity.fieldInActivePane(modal, fieldId).locator('input').first();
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

async function fillPortInAddressGroup(
    entity: LLMApplicationPageEntity,
    modal: Locator,
    protocolFieldId: string,
    port: number
) {
    const portInput = entity.portInputInAddressGroup(modal, protocolFieldId);
    await expect(portInput).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    await portInput.click({ timeout: E2E_ACTION_TIMEOUT });
    await portInput.fill(String(port), { timeout: E2E_ACTION_TIMEOUT });
}

async function fillAddressByFieldIds(
    page: Page,
    entity: LLMApplicationPageEntity,
    modal: Locator,
    protocolId: string,
    addressId: string,
    address: LLMAppAddressMock
) {
    await openSelectByFieldId(page, entity, modal, protocolId);
    await selectDropdownOption(page, entity, address.protocol);
    await entity.fieldInActivePane(modal, addressId).fill(address.host, { timeout: E2E_ACTION_TIMEOUT });
    await fillPortInAddressGroup(entity, modal, protocolId, address.port);
}

async function confirmBindingConflict(entity: LLMApplicationPageEntity, confirmModal: Locator) {
    const primaryButton = confirmModal.locator('.ant-modal-confirm-btns .ant-btn-primary').last();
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

async function waitForSuccessfulSaveModalClosed(
    page: Page,
    entity: LLMApplicationPageEntity,
    modal: Locator
) {
    for (let i = 0; i < 5; i++) {
        const confirmModal = entity.bindingConflictConfirmModal();
        const result = await Promise.race([
            modal.waitFor({ state: 'hidden', timeout: E2E_SAVE_TIMEOUT }).then(() => 'closed' as const),
            confirmModal.waitFor({ state: 'visible', timeout: E2E_SAVE_TIMEOUT }).then(() => 'conflict' as const),
        ]);
        if (result === 'closed') {
            await waitForActiveListLoaded(page, entity);
            return;
        }
        await confirmBindingConflict(entity, confirmModal);
    }
    await expect(modal).toBeHidden({ timeout: E2E_SAVE_TIMEOUT });
    await waitForActiveListLoaded(page, entity);
}

async function waitForAddAppFormReady(page: Page, entity: LLMApplicationPageEntity) {
    const modal = entity.addAppModal;
    await expect(modal.locator('.t-search-form.hide')).toHaveCount(0, { timeout: E2E_ASSERT_TIMEOUT });
    await expect(entity.fieldInActivePane(modal, 'appName')).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    await expect(entity.fieldInActivePane(modal, 'appPlatformType')).toBeVisible({
        timeout: E2E_ASSERT_TIMEOUT,
    });
    const dropdown = await openSelectByFieldId(page, entity, modal, 'appPlatformType');
    await expect(dropdown.locator('.ant-select-dropdown-menu-item').first()).toBeVisible({
        timeout: E2E_ASSERT_TIMEOUT,
    });
    await page.keyboard.press('Escape');
    await expect(dropdown).toBeHidden({ timeout: E2E_DROPDOWN_CLOSE_TIMEOUT });
}

async function openAddAppModal(page: Page, entity: LLMApplicationPageEntity) {
    await entity.addAppCard.click();
    await expect(entity.addAppModal).toBeVisible();
    await expect(entity.addAppModal.getByRole('tab', { name: '基础设置' })).toBeVisible();
    await waitForAddAppFormReady(page, entity);
}

async function fillAddAppBasicSettings(
    page: Page,
    entity: LLMApplicationPageEntity,
    basic: AddLLMAppFormMock['basic'],
    options?: { strategyTemplateName?: string }
) {
    const modal = entity.addAppModal;
    await entity.fieldInActivePane(modal, 'appName').fill(basic.appName, { timeout: E2E_ACTION_TIMEOUT });
    await openSelectByFieldId(page, entity, modal, 'appPlatformType');
    await selectDropdownOption(page, entity, basic.appPlatformName);
    if (options?.strategyTemplateName) {
        await selectDropdownOptionWithSearch(page, entity, modal, 'strategyTemplateId', options.strategyTemplateName);
    }
    await fillAddressByFieldIds(page, entity, modal, 'proxyAddressProtocol', 'proxyAddress', basic.proxy);
    await fillAddressByFieldIds(page, entity, modal, 'targetAddressProtocol', 'targetAddress', basic.target);
    await openSelectByFieldId(page, entity, modal, 'balance');
    await selectDropdownOption(page, entity, basic.balance);
    const wsSwitch = entity.fieldInActivePane(modal, 'websocketEnable');
    const isChecked = await wsSwitch.evaluate((el) => el.classList.contains('ant-switch-checked'));
    if (basic.websocketEnable !== isChecked) {
        await wsSwitch.click({ timeout: E2E_ACTION_TIMEOUT });
    }
}

async function createAppForm(
    page: Page,
    entity: LLMApplicationPageEntity,
    form: AddLLMAppFormMock,
    options?: { strategyTemplateName?: string }
) {
    await switchToCardView(page, entity);
    await expect(entity.addAppCard).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    await openAddAppModal(page, entity);
    await fillAddAppBasicSettings(page, entity, form.basic, options);
    await entity.addAppModal.getByRole('tab', { name: '高级设置' }).click();
    await expect(entity.activeFormPane(entity.addAppModal)).toBeVisible();
    await entity
        .fieldInActivePane(entity.addAppModal, 'host')
        .fill(form.advanced.host, { timeout: E2E_ACTION_TIMEOUT });
    await entity.addAppModal.locator('.ant-modal-footer .ant-btn-primary').click({
        timeout: E2E_ACTION_TIMEOUT,
    });
    await waitForSuccessfulSaveModalClosed(page, entity, entity.addAppModal);
    await expectAppVisible(page, entity, form.basic.appName);
}

// ==================== 对外单操作（ops） ====================

/** 新建应用（知识库 LLM 应用表单；runId 决定代理端口，固定名路线用固定 runId）。
 *  幂等：先删同名再建（ops 层前置自愈，不属于路线清理步骤）。
 *  环境偶发「保存弹窗不关」：失败后先确认是否已建成功，未建成则关弹窗重试一次。 */
export async function addApp(page: Page, appName: string, runId: string) {
    await deleteAppIfExists(page, appName);
    const entity = new LLMApplicationPageEntity(page);
    await gotoAppList(page, entity);
    const form = createKnowledgeBaseLLMAppMock(runId, appName);
    try {
        await createAppForm(page, entity, form);
    } catch (error) {
        if (await findAppCardByNameAcrossPages(page, entity, appName)) {
            return; // 实际已建成功（弹窗卡住但后端已保存）
        }
        console.log(`[addApp] 首次创建失败（${String(error).slice(0, 80)}），关弹窗重试一次`);
        await dismissOpenModals(page, entity).catch(() => undefined);
        await createAppForm(page, entity, form);
    }
}

/** 确保应用存在并绑定模板（创建时直接绑；同名已存在则复用，不删不建）。
 *  ⚠️ 刻意不做「先删同名再建」：53.199 实测应用删除后同端口重建，代理监听拉起极慢；
 *  固定名应用跨运行复用才能保住端口。需要全新应用的场景才用 addApp。 */
export async function ensureAppForTemplate(
    page: Page,
    appName: string,
    runId: string,
    templateName: string
) {
    const entity = new LLMApplicationPageEntity(page);
    await gotoAppList(page, entity);
    if (await findAppCardByNameAcrossPages(page, entity, appName)) {
        return;
    }
    const form = createKnowledgeBaseLLMAppMock(runId, appName);
    await createAppForm(page, entity, form, { strategyTemplateName: templateName });
}

/** 删除同名应用（不存在则跳过）。 */
export async function deleteAppIfExists(page: Page, appName: string) {
    const entity = new LLMApplicationPageEntity(page);
    await gotoAppList(page, entity);
    await entity.tabApp.click({ timeout: E2E_ACTION_TIMEOUT }).catch(() => undefined);
    if (!(await findAppCardByNameAcrossPages(page, entity, appName))) {
        return;
    }
    await deleteAppByName(page, entity, appName);
    await expectAppAbsentAcrossPages(page, entity, appName);
}

async function deleteAppByName(page: Page, entity: LLMApplicationPageEntity, appName: string) {
    await gotoAppList(page, entity);
    await findAppRowByNameAcrossPages(page, entity, appName);
    const row = entity.appRowByName(appName);
    await expect(row).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    await row.locator('.anticon-ellipsis').click({ timeout: E2E_ACTION_TIMEOUT });
    const menu = entity.visibleActionMenu();
    await expect(menu).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    await menu.getByText('删除', { exact: true }).click({ timeout: E2E_ACTION_TIMEOUT });
    const confirmModal = entity.deleteConfirmModal();
    await expect(confirmModal).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    await confirmModal.locator('.ant-btn-primary').click({ timeout: E2E_ACTION_TIMEOUT });
    await expect(confirmModal).toHaveCount(0, { timeout: E2E_ASSERT_TIMEOUT });
    await waitForActiveListLoaded(page, entity);
}

/** 关掉环境中偶发卡住的弹窗（最多 3 层）。 */
async function dismissOpenModals(page: Page, entity: LLMApplicationPageEntity) {
    for (let i = 0; i < 3; i++) {
        const closeButton = entity.visibleModalCloseButton();
        if (!(await closeButton.isVisible().catch(() => false))) {
            break;
        }
        await closeButton.click({ timeout: E2E_ACTION_TIMEOUT }).catch(async () => {
            await page.keyboard.press('Escape');
        });
    }
    await page.keyboard.press('Escape').catch(() => undefined);
}

/** 卡片视图跨页查找应用是否存在。 */
export async function appCardExists(page: Page, appName: string): Promise<boolean> {
    const entity = new LLMApplicationPageEntity(page);
    await gotoAppList(page, entity);
    return findAppCardByNameAcrossPages(page, entity, appName);
}

/** 开/关应用防护（卡片行内开关）。自包含：自行进列表找卡片；已是目标状态则不动。
 *  ⚠️ 关闭防护 ≠ 删除应用：代理端口监听保留，避免 53.199 删建即死。 */
export async function setAppProtectionEnabled(page: Page, appName: string, enabled: boolean) {
    const entity = new LLMApplicationPageEntity(page);
    await gotoAppList(page, entity);
    await switchToCardView(page, entity);
    await findAppCardByNameAcrossPages(page, entity, appName);
    const card = entity.appCardByName(appName);
    await expect(card).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    const switchControl = card.locator('.ant-switch').first();
    await expect(switchControl).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    const isChecked = await switchControl.evaluate((el) =>
        el.classList.contains('ant-switch-checked')
    );
    if (isChecked === enabled) {
        return;
    }
    await switchControl.click({ timeout: E2E_ACTION_TIMEOUT });
    await expect(switchControl).toHaveClass(
        enabled ? /ant-switch-checked/ : /^(?!.*ant-switch-checked).*$/,
        { timeout: E2E_ASSERT_TIMEOUT }
    );
}

/** 点击应用卡片「代理地址」链接，返回新打开的代理测试页。 */
export async function openAppProxyPage(page: Page, appName: string): Promise<Page> {
    const entity = new LLMApplicationPageEntity(page);
    await gotoAppList(page, entity);
    await switchToCardView(page, entity);
    await findAppCardByNameAcrossPages(page, entity, appName);
    const card = entity.appCardByName(appName);
    await expect(card).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    const proxyLink = entity.proxyLinkInCard(card);
    await expect(proxyLink).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    const [proxyPage] = await Promise.all([
        page.context().waitForEvent('page'),
        proxyLink.click({ timeout: E2E_ACTION_TIMEOUT }),
    ]);
    await proxyPage.waitForLoadState('domcontentloaded');
    return proxyPage;
}

/** 删除全部应用：列表视图读当前页全部名字 → 行内菜单直接删 → 下一个，不验证不跳转。
 *  列表随删除收缩，多轮直到清空（同名重复应用每轮删一个，下轮再删）。 */
export async function deleteAllApps(page: Page) {
    const entity = new LLMApplicationPageEntity(page);
    const deleted: string[] = [];
    for (let round = 0; round < 20; round++) {
        await gotoAppList(page, entity);
        await switchToListView(page, entity);
        await page
            .locator('.ant-tabs-tabpane-active .ant-table tr.ant-table-row')
            .first()
            .or(page.locator('.ant-table-placeholder'))
            .waitFor({ state: 'visible', timeout: 8_000 });
        const rows = page.locator('.ant-tabs-tabpane-active .ant-table tr.ant-table-row');
        const names = [
            ...new Set(
                (await rows.allInnerTexts())
                    .map((text) => text.replace(/\s+/g, ' ').trim().split(' ')[0])
                    .filter(Boolean)
            ),
        ];
        if (names.length === 0) {
            break;
        }
        for (const name of names) {
            const row = rows.filter({ hasText: name }).first();
            await row.locator('.anticon-ellipsis').click();
            const menu = entity.visibleActionMenu();
            await menu.getByText('删除', { exact: true }).click();
            const confirm = entity.deleteConfirmModal();
            await confirm.locator('.ant-btn-primary').click();
            await expect(confirm).toHaveCount(0, { timeout: 8_000 });
            deleted.push(name);
            console.log(`[deleteAllApps] 已删 ${deleted.length}：${name}`);
        }
    }
    console.log(`[deleteAllApps] 完成，共删除 ${deleted.length} 个应用`);
    return deleted;
}
