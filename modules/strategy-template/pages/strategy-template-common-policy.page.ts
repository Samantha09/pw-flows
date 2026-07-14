import { expect, type Locator, type Page } from '@playwright/test';
import { STRATEGY_TEMPLATE_ROUTE } from './strategy-template-risk-policy.page';

const ASSERT_TIMEOUT = 8_000;
const ACTION_TIMEOUT = 10_000;
const TABLE_LOAD_TIMEOUT = 60_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const SETTINGS_APPLY_DELAY_MS = 300;

export const COMMON_POLICY_ROUTE_PREFIX = `${STRATEGY_TEMPLATE_ROUTE}/`;

/**
 * 防护设置 - 策略模板详情 - 通用 CommonPolicy tab 页对象（账号安全/扫描防护/基础防护等均复用 commonPolicy 组件）。
 * 顶层内置规则模板表 + 设置抽屉 + 规则弹窗（EditRuleItem，ruleType 决定表单字段）。
 * 选择器逐字拷自 strategy-template-api-compliance.page.ts（同 CommonPolicy，通用）。
 * 新增走通用 UI：点「添加」→ 直接提交（这些 tab 的规则多为频率/阈值类，字段带默认值）。
 * 前置：模板需已绑定应用，否则后端 save 报「请先添加应用后再配置策略」。
 */
export class StrategyTemplateCommonPolicyPage {
    readonly detailTitle: Locator;

    constructor(private readonly page: Page, private readonly tabLabel: string) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
    }

    // ============ 进 tab / 加载 ============

    /** 进指定 tab；调用方需先 openTemplateSettingsByName 进入模板详情 */
    async switchToTab() {
        const tab = this.page.locator('.ant-tabs-tab').filter({ hasText: this.tabLabel }).first();
        await expect(tab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        if (!(await tab.evaluate((el) => el.classList.contains('ant-tabs-tab-active')))) {
            await tab.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(tab).toHaveClass(/ant-tabs-tab-active/, { timeout: ASSERT_TIMEOUT });
    }

    async expectLoaded(options?: { timeout?: number }) {
        const timeout = options?.timeout ?? ASSERT_TIMEOUT;
        await expect(this.detailTitle).toBeVisible({ timeout });
        await expect(this.topRoot()).toBeVisible({ timeout });
    }

    async waitForTableLoaded() {
        await expect(this.topRoot().locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        });
    }

    // ============ 顶层 ============

    async expectToolbarVisible() {
        await this.waitForTableLoaded();
        const root = this.topRoot();
        await expect(root.getByRole('button', { name: '批量操作' })).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
    }

    async expectColumnsVisible() {
        const header = this.topRoot().locator('.ant-table-thead').first();
        await expect(header).toContainText('风险名称', { timeout: ASSERT_TIMEOUT });
        await expect(header).toContainText('风险等级');
        await expect(header).toContainText('是否启用');
        await expect(header).toContainText('告警');
        await expect(header).toContainText('防护措施');
        await expect(header).toContainText('操作');
    }

    /** 读取顶层实际出现的模板名文本（用于匹配候选）；环境未返回则返回空数组 */
    async visibleTemplateNames(): Promise<string[]> {
        const root = this.topRoot();
        await this.waitForTableLoaded();
        await expect(root.locator('tr.ant-table-row').first())
            .toBeVisible({ timeout: ASSERT_TIMEOUT })
            .catch(() => undefined);
        const rows = root.locator('tr.ant-table-row');
        const count = await rows.count();
        const names: string[] = [];
        for (let i = 0; i < count; i++) {
            const text = (await rows.nth(i).innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
            names.push(text.slice(0, 60));
        }
        return names;
    }

    /** 返回首个匹配候选名的模板名（候选名片段命中即可）；都不命中返回 null */
    async firstAvailableTemplateName(candidates: readonly string[]): Promise<string | null> {
        const names = await this.visibleTemplateNames();
        for (const candidate of candidates) {
            const hit = names.find((n) => n.includes(candidate));
            if (hit) return candidate;
        }
        return null;
    }

    async setTemplateEnabled(templateName: string, enabled: boolean) {
        const row = this.templateRow(templateName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.setSwitchChecked(row.locator('.ant-switch').nth(0), enabled);
    }

    async setTemplateAlarmEnabled(templateName: string, enabled: boolean) {
        const row = this.templateRow(templateName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.setSwitchChecked(row.locator('.ant-switch').nth(1), enabled);
    }

    /** 首条「防护措施」可编辑行（LazyActionSelect；账号安全=507/521、扫描防护=523、API合规=522）。
     *  其余行该列为只读文本（见前端 commonPolicy/constant.js 的 notAllowActionChange）。
     *  返回该行 Locator；环境无可编辑行则返回 null。 */
    async firstEditableProtectionMeasureRow(): Promise<Locator | null> {
        const root = this.topRoot();
        await this.waitForTableLoaded();
        await expect(root.locator('tr.ant-table-row').first())
            .toBeVisible({ timeout: ASSERT_TIMEOUT })
            .catch(() => undefined);
        const rows = root.locator('tr.ant-table-row');
        const count = await rows.count();
        for (let i = 0; i < count; i++) {
            const row = rows.nth(i);
            if ((await row.locator('.lazy-action-select').count()) > 0) return row;
        }
        return null;
    }

    /** 行内「防护措施」下拉（LazyActionSelect，选项懒加载）切到指定选项。
     *  选择器同 strategy-template-api-compliance.page.ts 的 setProtectionMeasure。 */
    async setProtectionMeasureOnRow(row: Locator, action: string) {
        const dropdown = await this.openProtectionMeasureDropdown(row);
        const option = dropdown
            .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: action })
            .first();
        await expect(option).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await option.click({ timeout: ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
        await this.page.waitForTimeout(SETTINGS_APPLY_DELAY_MS);
    }

    /** 列出行内「防护措施」下拉所有选项文案（实测各规则选项不同：
     *  知识库越权访问=放行/拒答，撞库类=告警/阻断）。读完按 Escape 关下拉。
     *  选项懒加载：下拉打开后接口才返回选项，等数量稳定再读（否则只读到当前值一项）。 */
    async listProtectionMeasureOptionsOnRow(row: Locator): Promise<string[]> {
        const dropdown = await this.openProtectionMeasureDropdown(row);
        const items = dropdown.locator(
            '.ant-select-dropdown-menu-item, .ant-select-item-option'
        );
        let lastCount = -1;
        let stableRounds = 0;
        await expect
            .poll(
                async () => {
                    const count = await items.count();
                    if (count > 0 && count === lastCount) {
                        stableRounds++;
                    } else {
                        stableRounds = 0;
                        lastCount = count;
                    }
                    return stableRounds >= 2 ? count : 0;
                },
                { timeout: ASSERT_TIMEOUT, intervals: [200, 300, 500] }
            )
            .toBeGreaterThan(0);
        const count = await items.count();
        const options: string[] = [];
        for (let i = 0; i < count; i++) {
            options.push((await items.nth(i).innerText()).trim());
        }
        await this.page.keyboard.press('Escape');
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
        return options;
    }

    /** 读行内「防护措施」当前值（LazyActionSelect 展示文案）。 */
    async readProtectionMeasureOnRow(row: Locator): Promise<string> {
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const sel = row.locator('.lazy-action-select').first();
        return (await sel.innerText().catch(() => '')).trim();
    }

    private async openProtectionMeasureDropdown(row: Locator): Promise<Locator> {
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const select = row.locator('.lazy-action-select .ant-select, .ant-select').first();
        await select.locator('.ant-select-selection, .ant-select-selector').first().click({
            timeout: ACTION_TIMEOUT,
        });
        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .last();
        await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return dropdown;
    }

    /** 批量操作：勾选 names（不传则全选当前页）→ 批量操作 → 启用/禁用 → 确认 */
    async batchOperate(action: '启用' | '禁用', names?: string[]) {
        const root = this.topRoot();
        if (names && names.length > 0) {
            for (const name of names) {
                await root
                    .locator('tr.ant-table-row')
                    .filter({ hasText: name })
                    .locator('.ant-checkbox-input')
                    .first()
                    .check({ timeout: ACTION_TIMEOUT });
            }
        } else {
            await root.locator('.ant-table-thead .ant-checkbox-input').first().check({
                timeout: ACTION_TIMEOUT,
            });
        }
        await root.getByRole('button', { name: '批量操作' }).first().click({ timeout: ACTION_TIMEOUT });
        await this.page.getByRole('menuitem', { name: action }).first().click({ timeout: ACTION_TIMEOUT });
        await this.confirmInModal(/确定|确 定/);
        await this.waitForTableLoaded();
    }

    async searchByName(name: string) {
        const root = this.topRoot();
        const input = root.getByPlaceholder('请输入').first();
        await input.fill(name, { timeout: ACTION_TIMEOUT });
        await input.press('Enter');
        await this.waitForTableLoaded();
    }

    async expectPaginationTotalVisible() {
        await expect(
            this.topRoot()
                .locator('.ant-pagination')
                .getByText(/总共\s*\d+\s*条/)
                .first()
        ).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    // ============ 设置抽屉 ============

    /** 点模板行「设置」→ 等抽屉可见。templateName 为候选名 */
    async openSettingsDrawer(templateName: string) {
        await this.waitForTableLoaded();
        const row = this.templateRow(templateName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const settingBtn = await this.templateRowAction(templateName, /^设置$/);
        await this.clickRowEl(settingBtn);
        await expect(this.drawerRoot()).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.drawerRoot().locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        });
    }

    async expectDrawerColumnsVisible() {
        const header = this.drawerRoot().locator('.ant-table-thead').first();
        await expect(header).toContainText('规则内容', { timeout: ASSERT_TIMEOUT });
        await expect(header).toContainText('风险等级');
        await expect(header).toContainText('操作');
    }

    /** 抽屉底部「+ 添加」→ 等规则弹窗可见 */
    async clickAddRuleInDrawer() {
        const drawer = this.drawerRoot();
        await drawer.getByText('添加', { exact: false }).first().click({ timeout: ACTION_TIMEOUT });
        await expect(this.modalRoot()).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    /** 抽屉内自定义规则行数（等抽屉表加载完再计数） */
    async drawerRuleCount(): Promise<number> {
        await expect(this.drawerRoot().locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        }).catch(() => undefined);
        return this.drawerRoot().locator('tr.ant-table-row').count();
    }

    async expectRuleInDrawer(contentRe: string | RegExp) {
        await expect(this.drawerRuleRow(contentRe)).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    }

    async expectRuleNotInDrawer(contentRe: string | RegExp) {
        await expect(this.drawerRuleRow(contentRe)).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
    }

    /** 抽屉内删除规则：点删除 → 确认 → 行消失。返回是否曾找到并删除 */
    async deleteRuleInDrawer(contentRe: string | RegExp): Promise<boolean> {
        const row = this.drawerRuleRow(contentRe);
        if (!(await row.isVisible().catch(() => false))) {
            return false;
        }
        const delBtn = await this.drawerRowAction(contentRe, /^删除$/);
        await this.clickRowEl(delBtn);
        await this.confirmInModal(/确定|确 定|删除/);
        await expect(row).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
        return true;
    }

    /** 抽屉内删除规则（取消）：点删除 → 取消 → 行仍在 */
    async deleteRuleCancelInDrawer(contentRe: string | RegExp) {
        const row = this.drawerRuleRow(contentRe);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const delBtn = await this.drawerRowAction(contentRe, /^删除$/);
        await this.clickRowEl(delBtn);
        await this.confirmInModal(/取消|取 消/);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    /** 关闭抽屉 */
    async closeDrawer() {
        const close = this.drawerRoot().locator('.ant-drawer-close').first();
        if (await close.isVisible().catch(() => false)) {
            await close.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(this.drawerRoot()).toBeHidden({ timeout: ASSERT_TIMEOUT }).catch(() => undefined);
    }

    // ============ 新增 / 校验 / 编辑（通用 UI）============

    /**
     * UI 新建一条规则：调用方需先 openSettingsDrawer 打开某内置规则的抽屉。
     * 点「添加」→ 直接提交（这些 tab 的规则字段多带默认值，policyDesc 只读、riskLevel 隐藏默认，均不填）。
     * 返回 { created, rowKey }：created=提交后弹窗关闭且抽屉多出一行；rowKey=新行的 data-row-key（稳定锚点）。
     * 必填未填致提交失败时 created=false（已自动取消弹窗），调用方 skip。
     */
    async createRule(): Promise<{ created: boolean; rowKey: string | null }> {
        const beforeKeys = await this.drawerRowKeys();
        await this.clickAddRuleInDrawer();
        const modal = this.modalRoot();
        await expect(modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        try {
            await this.submitModal(modal);
        } catch {
            await this.cancelModal(modal);
            return { created: false, rowKey: null };
        }
        await expect(this.drawerRoot().locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        });
        await this.page.waitForTimeout(400); // 等新行内容渲染稳定
        const afterKeys = await this.drawerRowKeys();
        const rowKey = afterKeys.find((k) => !beforeKeys.includes(k)) ?? null;
        return { created: afterKeys.length > beforeKeys.length && !!rowKey, rowKey };
    }

    /** 按 rowKey 删除规则：点删除 → 确认 → 行消失。返回是否曾找到并删除 */
    async deleteRuleByKey(rowKey: string | null): Promise<boolean> {
        if (!rowKey) return false;
        const row = this.drawerRowByKey(rowKey);
        if (!(await row.isVisible().catch(() => false))) return false;
        const delBtn = await this.drawerRowByKeyAction(rowKey, /^删除$/);
        await this.clickRowEl(delBtn);
        await this.confirmInModal(/确定|确 定|删除/);
        await expect(row).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
        return true;
    }

    /** 按 rowKey 删除规则（取消）：点删除 → 取消 → 行仍在 */
    async deleteRuleCancelByKey(rowKey: string | null) {
        if (!rowKey) return;
        const row = this.drawerRowByKey(rowKey);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const delBtn = await this.drawerRowByKeyAction(rowKey, /^删除$/);
        await this.clickRowEl(delBtn);
        await this.confirmInModal(/取消|取 消/);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async expectRuleByKeyGone(rowKey: string | null) {
        if (!rowKey) return;
        await expect(this.drawerRowByKey(rowKey)).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
    }

    async expectRuleByKeyVisible(rowKey: string | null) {
        if (!rowKey) return;
        await expect(this.drawerRowByKey(rowKey)).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    }

    /** 编辑规则（按 rowKey）：改规则描述 → 保存。返回是否成功（false=policyDesc 只读或保存未生效）。 */
    async editRuleDescByKey(rowKey: string | null, newDesc: string): Promise<boolean> {
        if (!rowKey) return false;
        const editBtn = await this.drawerRowByKeyAction(rowKey, /^编辑$/);
        await this.clickRowEl(editBtn);
        const modal = this.modalRoot();
        await expect(modal.locator('#policyDesc')).toBeVisible({ timeout: ASSERT_TIMEOUT });
        try {
            await this.fillFieldByIdOrLabels(modal, ['policyDesc'], [/规则描述|描述/], newDesc);
            await this.submitModal(modal);
        } catch {
            await this.cancelModal(modal);
            return false;
        }
        return true;
    }

    /** 重新打开某规则（按 rowKey）编辑弹窗，读规则描述回填值后取消 */
    async readRuleDescByKey(rowKey: string | null): Promise<string> {
        if (!rowKey) return '';
        const editBtn = await this.drawerRowByKeyAction(rowKey, /^编辑$/);
        await this.clickRowEl(editBtn);
        const modal = this.modalRoot();
        await expect(modal.locator('#policyDesc')).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const direct = modal.locator('textarea#policyDesc').first();
        let value = '';
        if (await direct.isVisible().catch(() => false)) {
            value = await direct.inputValue({ timeout: ACTION_TIMEOUT });
        } else {
            const container = this.fieldContainer(modal, /规则描述|描述/);
            value = await container
                .locator('textarea, input:not([type="hidden"])')
                .first()
                .inputValue({ timeout: ACTION_TIMEOUT });
        }
        await this.cancelModal(modal);
        return value;
    }

    /**
     * 表单校验：打开新增弹窗 → 直接提交（不填）→ 断言出现校验提示且弹窗仍在。
     * 返回是否出现了校验提示（未出现=该 ruleType 字段都有默认值、空提交也能过→调用方 skip 并清理误建的规则）。
     */
    async expectValidationShown(): Promise<boolean> {
        const beforeKeys = await this.drawerRowKeys();
        await this.clickAddRuleInDrawer();
        const modal = this.modalRoot();
        await expect(modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.submitModalRaw(modal);
        const errorVisible = await modal
            .locator('.ant-form-explain, .ant-form-item-explain, .ant-form-item-with-help')
            .first()
            .isVisible()
            .catch(() => false);
        if (!errorVisible) {
            // 空提交可能直接成功建了规则：关弹窗并删掉新增行
            await this.cancelModal(modal).catch(() => undefined);
            await expect(modal).toBeHidden({ timeout: TABLE_LOAD_TIMEOUT }).catch(() => undefined);
            const afterKeys = await this.drawerRowKeys();
            const newKey = afterKeys.find((k) => !beforeKeys.includes(k)) ?? null;
            await this.deleteRuleByKey(newKey).catch(() => undefined);
        } else {
            await this.cancelModal(modal);
        }
        return errorVisible;
    }

    /** 编辑规则：打开某规则编辑弹窗 → 改规则描述 → 保存。返回是否成功
     *  （false=policyDesc 只读不可填或保存未生效，调用方 skip）。 */
    async editRuleDesc(contentRe: string | RegExp, newDesc: string): Promise<boolean> {
        const row = this.drawerRuleRow(contentRe);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const editBtn = await this.drawerRowAction(contentRe, /^编辑$/);
        await this.clickRowEl(editBtn);
        const modal = this.modalRoot();
        await expect(modal.locator('#policyDesc')).toBeVisible({ timeout: ASSERT_TIMEOUT });
        try {
            await this.fillFieldByIdOrLabels(modal, ['policyDesc'], [/规则描述|描述/], newDesc);
            await this.submitModal(modal);
        } catch {
            await this.cancelModal(modal);
            return false;
        }
        return true;
    }

    /** 重新打开某规则的编辑弹窗，读取规则描述回填值后取消。用于核对编辑是否生效 */
    async readRuleDesc(contentRe: string | RegExp): Promise<string> {
        const row = this.drawerRuleRow(contentRe);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const editBtn = await this.drawerRowAction(contentRe, /^编辑$/);
        await this.clickRowEl(editBtn);
        const modal = this.modalRoot();
        await expect(modal.locator('#policyDesc')).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const direct = modal.locator('textarea#policyDesc').first();
        let value = '';
        if (await direct.isVisible().catch(() => false)) {
            value = await direct.inputValue({ timeout: ACTION_TIMEOUT });
        } else {
            const container = this.fieldContainer(modal, /规则描述|描述/);
            value = await container
                .locator('textarea, input:not([type="hidden"])')
                .first()
                .inputValue({ timeout: ACTION_TIMEOUT });
        }
        await this.cancelModal(modal);
        return value;
    }

    // ============ 以下私有方法 ============

    private fieldContainer(modal: Locator, labelPattern: RegExp): Locator {
        return modal
            .locator('.ant-form-item, .form-item, .ant-row')
            .filter({ hasText: labelPattern })
            .first();
    }

    private async fillFieldByIdOrLabels(
        modal: Locator,
        fieldIds: string[],
        labels: RegExp[],
        value: string
    ) {
        for (const fieldId of fieldIds) {
            const input = modal.locator(`#${fieldId}`).first();
            if (!(await input.isVisible().catch(() => false))) {
                continue;
            }
            await input.fill(value, { timeout: ACTION_TIMEOUT });
            await expect(input).toHaveValue(value, { timeout: ASSERT_TIMEOUT });
            return;
        }
        await this.fillTextField(modal, labels, value);
    }

    private async fillTextField(modal: Locator, labels: RegExp[], value: string) {
        const filled = await this.tryFillTextField(modal, labels, value);
        if (!filled) {
            const modalText = await this.modalDebugText(modal);
            throw new Error(
                `未找到可填写字段：${labels.map(String).join(' / ')}；当前弹窗文本：${modalText}`
            );
        }
    }

    private async tryFillTextField(modal: Locator, labels: RegExp[], value: string) {
        for (const label of labels) {
            const container = this.fieldContainer(modal, label);
            if (!(await container.isVisible().catch(() => false))) {
                continue;
            }
            const input = container.locator('textarea, input:not([type="hidden"])').first();
            if (!(await input.isVisible().catch(() => false))) {
                continue;
            }
            await input.fill(value, { timeout: ACTION_TIMEOUT });
            await expect(input).toHaveValue(value, { timeout: ASSERT_TIMEOUT });
            return true;
        }
        return false;
    }

    private async modalDebugText(modal: Locator): Promise<string> {
        const text = (await modal.innerText().catch(() => '无法读取弹窗文本'))
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 1000);
        return text;
    }

    private async submitModal(modal: Locator) {
        await modal
            .locator('.ant-modal-footer')
            .getByRole('button')
            .filter({ hasText: /确定|确 定|保存|提交/ })
            .first()
            .click({ timeout: ACTION_TIMEOUT });
        try {
            await expect(modal).toBeHidden({ timeout: TABLE_LOAD_TIMEOUT });
        } catch (e) {
            throw new Error(`submitModal 提交后弹窗未关闭（校验未通过或必填未填）。\n${e}`);
        }
        await this.page.waitForTimeout(500);
    }

    /** 仅点提交、不等待关闭（用于校验用例：期望弹窗因校验失败而保持打开） */
    private async submitModalRaw(modal: Locator) {
        await modal
            .locator('.ant-modal-footer')
            .getByRole('button')
            .filter({ hasText: /确定|确 定|保存|提交/ })
            .first()
            .click({ timeout: ACTION_TIMEOUT });
    }

    private async setSwitchChecked(switchControl: Locator, enabled: boolean) {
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
        await this.page.waitForTimeout(SETTINGS_APPLY_DELAY_MS);
    }

    private async cancelModal(modal: Locator) {
        const cancel = modal
            .locator('.ant-modal-close, .ant-modal-footer button')
            .filter({ hasText: /取消|关闭/ })
            .first();
        if (await cancel.isVisible().catch(() => false)) {
            await cancel.click({ timeout: ACTION_TIMEOUT });
        } else {
            await this.page.keyboard.press('Escape').catch(() => undefined);
        }
        await expect(modal).toBeHidden({ timeout: ASSERT_TIMEOUT }).catch(() => undefined);
    }

    private async confirmInModal(buttonPattern: RegExp) {
        const confirm = this.page.locator('.ant-modal-confirm').last();
        if (await confirm.isVisible().catch(() => false)) {
            await confirm
                .locator('.ant-modal-confirm-btns')
                .getByRole('button')
                .filter({ hasText: buttonPattern })
                .first()
                .click({ timeout: ACTION_TIMEOUT });
        }
    }

    // ---- 三层定位（拷自 API合规/数据泄露页）----

    private topRoot(): Locator {
        return this.page.locator('.ant-tabs-tabpane-active .page-risk-strategy').first();
    }

    private templateRow(templateName: string): Locator {
        return this.topRoot()
            .locator('tr.ant-table-row')
            .filter({ hasText: templateName })
            .first();
    }

    private async templateRowAction(templateName: string, action: RegExp): Promise<Locator> {
        const root = this.topRoot();
        const mainRow = this.templateRow(templateName);
        const key = await mainRow.getAttribute('data-row-key').catch(() => null);
        const scope = key ? root.locator(`tr[data-row-key="${key}"]`) : mainRow;
        return scope.locator('a, button').filter({ hasText: action }).first();
    }

    private async drawerRowAction(
        contentRe: string | RegExp,
        action: RegExp
    ): Promise<Locator> {
        const drawer = this.drawerRoot();
        const mainRow = this.drawerRuleRow(contentRe);
        const key = await mainRow.getAttribute('data-row-key').catch(() => null);
        const scope = key ? drawer.locator(`tr[data-row-key="${key}"]`) : mainRow;
        return scope.locator('a, button').filter({ hasText: action }).first();
    }

    private async clickRowEl(loc: Locator) {
        try {
            await loc.evaluate((el) => (el as HTMLElement).click());
        } catch {
            await loc.click({ timeout: ACTION_TIMEOUT, force: true });
        }
    }

    private drawerRoot(): Locator {
        return this.page.locator('.ant-drawer-right:not(.ant-drawer-hidden)').last();
    }

    /** 规则弹窗根（className="strategy-form"） */
    private modalRoot(): Locator {
        return this.page
            .locator('.ant-modal.strategy-form .ant-modal-content, .ant-modal-content')
            .filter({ hasText: /添加.*规则|编辑.*规则|规则描述|风险等级/ })
            .last();
    }

    private drawerRuleRow(contentRe: string | RegExp): Locator {
        return this.drawerRoot()
            .locator('tr.ant-table-row')
            .filter({ hasText: contentRe })
            .last();
    }

    /** 抽屉当前所有规则行的 data-row-key（建规则前后对比→拿新行 key 作稳定锚点） */
    private async drawerRowKeys(): Promise<string[]> {
        const rows = this.drawerRoot().locator('tr.ant-table-row');
        const count = await rows.count();
        const keys: string[] = [];
        for (let i = 0; i < count; i++) {
            const k = await rows.nth(i).getAttribute('data-row-key').catch(() => null);
            if (k) keys.push(k);
        }
        return keys;
    }

    private drawerRowByKey(rowKey: string): Locator {
        return this.drawerRoot().locator(`tr.ant-table-row[data-row-key="${rowKey}"]`).first();
    }

    private async drawerRowByKeyAction(rowKey: string, action: RegExp): Promise<Locator> {
        return this.drawerRowByKey(rowKey).locator('a, button').filter({ hasText: action }).first();
    }
}
