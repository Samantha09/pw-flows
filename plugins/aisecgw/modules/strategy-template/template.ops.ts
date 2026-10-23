/**
 * 策略模板单操作（动作层；定位器见 template.page.ts 实体）。
 * 供 spec 用例与 routes 测试路线复用。
 * 原始记录：raw/strategy-template/strategy-template-add.ts + pages/protection-setting-strategy-template.page.ts。
 */
import { expect, type Page } from '@playwright/test';
import { strategyTemplateMocks } from '../../data/protection-setting-strategy-template.mock';
import {
    STRATEGY_TEMPLATE_LIST_URL,
    STRATEGY_TEMPLATE_ROUTE,
    StrategyTemplatePageEntity,
} from './template.page';

const ASSERT_TIMEOUT = 5_000;
const ACTION_TIMEOUT = 5_000;
const FORM_TIMEOUT = 5_000;
const DETAIL_TIMEOUT = 5_000;

// ==================== 列表导航（内部 helper） ====================

function isOnListPage(page: Page): boolean {
    const hash = new URL(page.url()).hash;
    return hash.includes(STRATEGY_TEMPLATE_ROUTE) && !hash.includes('templateId=');
}

async function dismissOpenModals(page: Page, entity: StrategyTemplatePageEntity) {
    for (let i = 0; i < 3; i++) {
        const modalWrap = entity.visibleModalWrap();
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
                await page.keyboard.press('Escape');
            });
        } else if (await closeButton.isVisible().catch(() => false)) {
            await closeButton.click({ timeout: ACTION_TIMEOUT }).catch(async () => {
                await page.keyboard.press('Escape');
            });
        } else {
            await page.keyboard.press('Escape');
        }
        await expect(modalWrap).toBeHidden({ timeout: ASSERT_TIMEOUT }).catch(() => undefined);
    }
}

async function expectLoaded(page: Page, entity: StrategyTemplatePageEntity) {
    await expect(page).toHaveURL(/strategyTemplate/, { timeout: ASSERT_TIMEOUT });
    await expect(entity.pageRoot).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await expect(entity.titleBar).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await expect(entity.titleBar).toContainText(strategyTemplateMocks.pageTitle, {
        timeout: ASSERT_TIMEOUT,
    });
    await expect(entity.table).toBeVisible({ timeout: ASSERT_TIMEOUT });
}

async function openListFromSidebar(page: Page, entity: StrategyTemplatePageEntity) {
    if (!page.url().includes('/apiAudit/index.html')) {
        await page.goto('/apiAudit/index.html');
        await page.waitForLoadState('domcontentloaded', { timeout: DETAIL_TIMEOUT }).catch(() => undefined);
    }
    const protectionMenu = entity.menuByTitle('防护设置');
    const strategyTemplateMenu = entity.menuByTitle('策略模板');
    if (!(await strategyTemplateMenu.isVisible().catch(() => false))) {
        await expect(protectionMenu).toBeVisible({ timeout: DETAIL_TIMEOUT });
        await protectionMenu.click({ timeout: ACTION_TIMEOUT });
    }
    await expect(strategyTemplateMenu).toBeVisible({ timeout: DETAIL_TIMEOUT });
    await strategyTemplateMenu.click({ timeout: ACTION_TIMEOUT });
    await expect(page).toHaveURL(/strategyTemplate/, { timeout: DETAIL_TIMEOUT });
}

/** 打开策略模板列表页（已在列表则直接用）。 */
export async function gotoTemplateList(page: Page, options?: { resetSearch?: boolean }) {
    const entity = new StrategyTemplatePageEntity(page);
    await dismissOpenModals(page, entity);
    if (!isOnListPage(page)) {
        await page.goto(STRATEGY_TEMPLATE_LIST_URL);
        await page.waitForLoadState('networkidle', { timeout: DETAIL_TIMEOUT }).catch(() => undefined);
    }
    if (isOnListPage(page) && (await entity.pageRoot.isVisible({ timeout: 3_000 }).catch(() => false))) {
        await expectLoaded(page, entity);
        await dismissOpenModals(page, entity);
        if (options?.resetSearch) {
            await clearTemplateSearch(page);
        }
        return;
    }
    await openListFromSidebar(page, entity);
    await expectLoaded(page, entity);
    await dismissOpenModals(page, entity);
    if (options?.resetSearch) {
        await clearTemplateSearch(page);
    }
}

/** 等待表格 loading 消失并渲染出数据行或空状态 */
async function waitForTableReloaded(page: Page, entity: StrategyTemplatePageEntity) {
    await page.waitForFunction(
        () => document.querySelector('.page-risk-strategy .ant-spin-spinning') === null,
        { timeout: FORM_TIMEOUT }
    );
    await expect(
        entity.table
            .locator('.ant-table-tbody tr.ant-table-row')
            .first()
            .or(entity.table.locator('.ant-empty, .ant-table-placeholder').first())
    ).toBeVisible({ timeout: FORM_TIMEOUT });
}

/** 按名称搜索模板。 */
export async function searchTemplateByName(page: Page, name: string) {
    const entity = new StrategyTemplatePageEntity(page);
    if (!isOnListPage(page) || !(await entity.searchInput.isVisible().catch(() => false))) {
        await gotoTemplateList(page);
    }
    await entity.searchInput.fill(name, { timeout: ACTION_TIMEOUT });
    await entity.searchInput.press('Enter');
    await waitForTableReloaded(page, entity);
}

async function clearTemplateSearch(page: Page) {
    const entity = new StrategyTemplatePageEntity(page);
    await entity.searchInput.fill('', { timeout: ACTION_TIMEOUT });
    await entity.searchInput.press('Enter');
    await waitForTableReloaded(page, entity);
}

/** 当前表格中是否存在指定名称的模板行。 */
export async function templateHasRow(page: Page, name: string): Promise<boolean> {
    const entity = new StrategyTemplatePageEntity(page);
    return entity.rowByName(name).isVisible().catch(() => false);
}

/** 断言模板行存在。 */
export async function expectTemplateRowExists(page: Page, name: string) {
    const entity = new StrategyTemplatePageEntity(page);
    await expect(entity.rowByName(name)).toBeVisible({ timeout: ASSERT_TIMEOUT });
}

/** 启用/停用模板（列表行内状态开关）。自包含：自行回列表并搜索；已是目标状态则不动。 */
export async function setTemplateEnabled(page: Page, name: string, enabled: boolean) {
    const entity = new StrategyTemplatePageEntity(page);
    await gotoTemplateList(page);
    await searchTemplateByName(page, name);
    const row = entity.rowByName(name);
    await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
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

async function expectTemplateRowNotExists(page: Page, name: string) {
    const entity = new StrategyTemplatePageEntity(page);
    await expect(entity.rowByName(name)).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
}

// ==================== 表单动作（内部 helper） ====================

async function expectAddModalVisible(entity: StrategyTemplatePageEntity) {
    await expect(entity.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await expect(entity.modalTitle).toContainText(strategyTemplateMocks.addModalTitle, {
        timeout: ASSERT_TIMEOUT,
    });
    await expect(entity.nameInput).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await expect(entity.descInput).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await expect(entity.bindAppSelect).toBeVisible({ timeout: ASSERT_TIMEOUT });
}

async function expectEditModalVisible(entity: StrategyTemplatePageEntity) {
    await expect(entity.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await expect(entity.modalTitle).toContainText(strategyTemplateMocks.editModalTitle, {
        timeout: ASSERT_TIMEOUT,
    });
    await expect(entity.bindAppSelect).toBeVisible({ timeout: ASSERT_TIMEOUT });
}

async function clickEditByName(entity: StrategyTemplatePageEntity, name: string) {
    const row = entity.rowByName(name);
    const editLink = row.locator('a').filter({ hasText: '编辑' }).first();
    await editLink.click({ timeout: ACTION_TIMEOUT });
}

async function clickDeleteByName(page: Page, entity: StrategyTemplatePageEntity, name: string) {
    const row = entity.rowByName(name);
    const deleteLink = row.locator('a.color-high').filter({ hasText: '删除' }).first();
    await deleteLink.click({ timeout: ACTION_TIMEOUT });
    const confirmModal = entity.deleteConfirmModal();
    await expect(confirmModal).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await confirmModal
        .locator('.ant-modal-confirm-btns')
        .getByRole('button')
        .filter({ hasText: /确定|确 定/ })
        .click({ timeout: ACTION_TIMEOUT });
}

async function openBindAppDropdown(page: Page, entity: StrategyTemplatePageEntity) {
    await entity.bindAppSelect.scrollIntoViewIfNeeded();
    await entity.bindAppSelect.locator('.ant-select-selection').click({ timeout: ACTION_TIMEOUT });
    const dropdown = entity.visibleDropdown();
    await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
    return dropdown;
}

async function expectBindAppTagVisible(entity: StrategyTemplatePageEntity, appName: string) {
    await expect(entity.bindAppTag(appName)).toBeVisible({ timeout: ASSERT_TIMEOUT });
}

async function selectBindAppByName(page: Page, entity: StrategyTemplatePageEntity, appName: string) {
    let dropdown = entity.visibleDropdown();
    if (!(await dropdown.isVisible().catch(() => false))) {
        dropdown = await openBindAppDropdown(page, entity);
    }
    const option = dropdown
        .locator('.ant-select-dropdown-menu-item')
        .getByText(appName, { exact: true });
    await expect(option).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await option.click({ timeout: ACTION_TIMEOUT });
    await expectBindAppTagVisible(entity, appName);
}

async function selectBindAppsByNames(page: Page, entity: StrategyTemplatePageEntity, appNames: string[]) {
    for (const appName of appNames) {
        await selectBindAppByName(page, entity, appName);
    }
    // 多选下拉选择后保持展开，点击弹窗标题关闭下拉，避免遮挡提交按钮
    await entity.modalTitle.click({ timeout: ACTION_TIMEOUT });
    await expect(page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')).toHaveCount(0, {
        timeout: ASSERT_TIMEOUT,
    });
}

async function getSelectedBindAppTags(entity: StrategyTemplatePageEntity): Promise<string[]> {
    const tags = entity.bindAppTags();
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

async function clearBindAppsIfAny(entity: StrategyTemplatePageEntity) {
    await expect(entity.bindAppSelect).toBeVisible({ timeout: ASSERT_TIMEOUT });
    for (let i = 0; i < 20; i++) {
        const tags = entity.bindAppTags();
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
        await expect(tags).toHaveCount(Math.max(0, count - 1), { timeout: ASSERT_TIMEOUT });
    }
    await expect(entity.bindAppTags()).toHaveCount(0, { timeout: ASSERT_TIMEOUT });
}

async function fillTemplateForm(
    page: Page,
    entity: StrategyTemplatePageEntity,
    name: string,
    desc: string
) {
    await entity.nameInput.fill(name, { timeout: ACTION_TIMEOUT });
    await entity.descInput.fill(desc, { timeout: ACTION_TIMEOUT });
    void page;
}

async function expectCreateSuccessToast(page: Page, entity: StrategyTemplatePageEntity) {
    try {
        await expect(entity.modal).toHaveCount(0, { timeout: FORM_TIMEOUT });
    } catch {
        const errorMessage = page
            .locator('.ant-message-notice-content, .ant-form-explain, .ant-form-item-explain-error')
            .first();
        if (await errorMessage.isVisible().catch(() => false)) {
            const text = await errorMessage.innerText();
            throw new Error(`新增保存失败，页面提示：${text}`);
        }
        throw new Error('新增保存后弹窗未关闭，未检测到明确错误提示');
    }
}

async function expectModifySuccessToast(page: Page, entity: StrategyTemplatePageEntity) {
    try {
        await expect(entity.modal).toHaveCount(0, { timeout: FORM_TIMEOUT });
    } catch {
        const errorMessage = page
            .locator('.ant-message-notice-content, .ant-form-explain, .ant-form-item-explain-error')
            .first();
        if (await errorMessage.isVisible().catch(() => false)) {
            const text = await errorMessage.innerText();
            throw new Error(`编辑保存失败，页面提示：${text}`);
        }
        throw new Error('编辑保存后弹窗未关闭，未检测到明确错误提示');
    }
}

async function createTemplateIfMissing(page: Page, name: string, desc: string) {
    const entity = new StrategyTemplatePageEntity(page);
    await gotoTemplateList(page);
    await searchTemplateByName(page, name);
    if (await templateHasRow(page, name)) {
        return;
    }
    await entity.addButton.click({ timeout: ACTION_TIMEOUT });
    await expectAddModalVisible(entity);
    await fillTemplateForm(page, entity, name, desc);
    await entity.submitButton.click({ timeout: ACTION_TIMEOUT });
    await expectCreateSuccessToast(page, entity);
    await searchTemplateByName(page, name);
    await expectTemplateRowExists(page, name);
}

async function clearTemplateBindAppsIfAny(page: Page, name: string) {
    const entity = new StrategyTemplatePageEntity(page);
    await gotoTemplateList(page);
    await searchTemplateByName(page, name);
    if (!(await templateHasRow(page, name))) {
        return;
    }
    await clickEditByName(entity, name);
    await expectEditModalVisible(entity);
    await clearBindAppsIfAny(entity);
    await entity.submitButton.click({ timeout: ACTION_TIMEOUT });
    await expectModifySuccessToast(page, entity);
    await searchTemplateByName(page, name);
    await expectTemplateRowExists(page, name);
}

async function deleteTemplateByName(page: Page, name: string) {
    await gotoTemplateList(page);
    await searchTemplateByName(page, name);
    if (!(await templateHasRow(page, name))) {
        return;
    }
    const entity = new StrategyTemplatePageEntity(page);
    await clickDeleteByName(page, entity, name);
    await expect(page.getByText('删除成功')).toBeVisible({ timeout: FORM_TIMEOUT });
    await searchTemplateByName(page, name);
    await expectTemplateRowNotExists(page, name);
}

/** 打开模板详情（策略设置）页。 */
export async function openTemplateSettingsByName(page: Page, name: string) {
    const entity = new StrategyTemplatePageEntity(page);
    await gotoTemplateList(page, { resetSearch: true });
    await searchTemplateByName(page, name);
    const row = entity.rowByName(name);
    await expect(row).toBeVisible({ timeout: FORM_TIMEOUT });
    const settingsLink = row.locator('a').filter({ hasText: '策略设置' }).first();
    await settingsLink.click({ timeout: ACTION_TIMEOUT });
    await expect(entity.detailTitle()).toBeVisible({ timeout: DETAIL_TIMEOUT });
}

// ==================== 对外单操作（ops） ====================

/** 新建策略模板。recreate=true 时先删同名再建（ops 层前置自愈，不属于路线清理步骤）；
 *  recreate=false（默认）同名已存在则跳过——共享固定模板（如 e2e_ac_template）用它，避免误删。
 *  环境偶发「保存弹窗不关」：失败后确认是否已建成功，未建成则关弹窗重试一次。 */
export async function addTemplate(page: Page, name: string, desc: string, options?: { recreate?: boolean }) {
    if (options?.recreate) {
        await deleteTemplateIfExists(page, name);
    }
    try {
        await createTemplateIfMissing(page, name, desc);
    } catch (error) {
        await gotoTemplateList(page);
        await searchTemplateByName(page, name);
        if (await templateHasRow(page, name)) {
            return; // 实际已建成功（弹窗卡住但后端已保存）
        }
        console.log(`[addTemplate] 首次创建失败（${String(error).slice(0, 80)}），关弹窗重试一次`);
        await page
            .locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal-close')
            .first()
            .click()
            .catch(() => undefined);
        await createTemplateIfMissing(page, name, desc);
    }
}

/** 删除同名策略模板（先清绑定应用，不存在则跳过）。 */
export async function deleteTemplateIfExists(page: Page, name: string) {
    await clearTemplateBindAppsIfAny(page, name).catch(() => undefined);
    await deleteTemplateByName(page, name).catch(() => undefined);
}

/** 删除全部策略模板（keep 名单保留，默认保留系统「默认模板」，它页面上不可删）。
 *  读当前页全部名字 → 行内「删除」直接删 → 下一个，不验证不搜索；多轮直到没有可删行。 */
export async function deleteAllTemplates(page: Page, options?: { keep?: string[] }) {
    const keep = options?.keep ?? ['默认模板'];
    const deleted: string[] = [];
    for (let round = 0; round < 20; round++) {
        await gotoTemplateList(page, { resetSearch: true });
        await expect(page.locator('tr.ant-table-row, .ant-table-placeholder').first()).toBeVisible({
            timeout: 8_000,
        });
        const rows = page.locator('tr.ant-table-row');
        const names = [
            ...new Set(
                (await rows.allInnerTexts())
                    .map((text) => text.replace(/\s+/g, ' ').trim().split(' ')[0])
                    .filter((name) => name && !keep.some((k) => name === k || name.startsWith(k)))
            ),
        ];
        if (names.length === 0) {
            break;
        }
        for (const name of names) {
            const row = rows.filter({ hasText: name }).first();
            await row.locator('a.color-high').filter({ hasText: '删除' }).first().click();
            const confirm = page.locator('.ant-modal-confirm');
            await confirm.locator('.ant-btn-primary').click();
            await expect(confirm).toHaveCount(0, { timeout: 8_000 });
            deleted.push(name);
            console.log(`[deleteAllTemplates] 已删 ${deleted.length}：${name}`);
        }
    }
    console.log(`[deleteAllTemplates] 完成，共删除 ${deleted.length} 个模板`);
    return deleted;
}

/** 模板绑定应用（已绑定则跳过；多选下拉重复点会反选，必须先读已选 tag）。
 *  绑定冲突（应用已绑其他模板）会弹确认框，直接点确认解绑并绑到当前模板。
 *  环境偶发「保存弹窗不关」：失败后重开编辑弹窗确认是否已绑定，未绑定则重试一次。 */
export async function bindAppToTemplate(page: Page, templateName: string, appName: string) {
    const entity = new StrategyTemplatePageEntity(page);

    const openEditModal = async () => {
        await gotoTemplateList(page);
        await searchTemplateByName(page, templateName);
        await clickEditByName(entity, templateName);
        await expectEditModalVisible(entity);
        return getSelectedBindAppTags(entity);
    };
    const closeModal = () =>
        page
            .locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal-close')
            .first()
            .click()
            .catch(() => undefined);
    /** 提交 → 如出现绑定冲突确认框则点确认 → 等编辑弹窗关闭 */
    const submitAndConfirm = async () => {
        await entity.submitButton.click({ timeout: ACTION_TIMEOUT });
        const confirmModal = page.locator('.ant-modal-confirm');
        const conflictVisible = await confirmModal
            .waitFor({ state: 'visible', timeout: 3_000 })
            .then(() => true)
            .catch(() => false);
        if (conflictVisible) {
            await confirmModal.locator('.ant-btn-primary').first().click({ timeout: 5_000 });
        }
        await expectModifySuccessToast(page, entity);
    };

    const boundTags = await openEditModal();
    if (boundTags.some((tag) => tag.includes(appName))) {
        await closeModal();
        return;
    }

    await selectBindAppsByNames(page, entity, [appName]);
    try {
        await submitAndConfirm();
    } catch (error) {
        console.log(`[bindAppToTemplate] 保存弹窗未关（${String(error).slice(0, 60)}），确认绑定状态`);
        const tagsAfter = await openEditModal();
        if (tagsAfter.some((tag) => tag.includes(appName))) {
            await closeModal();
            return; // 实际已绑定成功
        }
        await selectBindAppsByNames(page, entity, [appName]);
        await submitAndConfirm();
    }
}
