import { expect, type Locator, type Page } from '@playwright/test';
import { STRATEGY_TEMPLATE_ROUTE } from './strategy-template-risk-policy.page';
import type { DataLeakageRuleMock } from '../../../data/strategy-template-data-leakage.mock';

const ASSERT_TIMEOUT = 8_000;
const ACTION_TIMEOUT = 10_000;
const TABLE_LOAD_TIMEOUT = 60_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const SETTINGS_APPLY_DELAY_MS = 300;

export const DATA_LEAKAGE_POLICY_ROUTE = `${STRATEGY_TEMPLATE_ROUTE}/dataLeakage`;
export const DATA_LEAKAGE_TAB = '数据泄露';

/** 防护设置 - 策略模板详情 - 数据泄露（顶层模板表 + 设置抽屉 + 规则弹窗） */
export class StrategyTemplateDataLeakagePage {
    readonly detailTitle: Locator;

    constructor(private readonly page: Page) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
    }

    // ============ 进 tab / 加载 ============

    /** 进数据泄露 tab；调用方需先 openTemplateSettingsByName 进入模板详情 */
    async switchToDataLeakageTab() {
        const tab = this.page.locator('.ant-tabs-tab').filter({ hasText: DATA_LEAKAGE_TAB }).first();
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
        await expect(root.getByRole('button', { name: '数据标签设置' })).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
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

    async setTotalSwitch(enabled: boolean) {
        await this.waitForTableLoaded();
        const sw = this.totalSwitch();
        if (!(await sw.isVisible().catch(() => false))) {
            return;
        }
        await this.setSwitchChecked(sw, enabled);
    }

    /** 探活：读取顶层实际出现的模板名文本（用于匹配候选 137/141/142）；环境未返回则返回空数组 */
    async visibleTemplateNames(): Promise<string[]> {
        const root = this.topRoot();
        await this.waitForTableLoaded();
        // 行在 spin 消失后仍可能滞后渲染，等首行出现再读（顶层恒有 3 个模板）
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

    /** 防护措施下拉（LazyActionSelect，选项懒加载）：在 告警/阻断 间切换 */
    async setProtectionMeasure(templateName: string, action: '告警' | '阻断') {
        const row = this.templateRow(templateName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const select = row.locator('.lazy-action-select .ant-select, .ant-select').first();
        await select.locator('.ant-select-selection, .ant-select-selector').first().click({
            timeout: ACTION_TIMEOUT,
        });
        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .last();
        await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const option = dropdown
            .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: action })
            .first();
        await expect(option).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await option.click({ timeout: ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
        await this.page.waitForTimeout(SETTINGS_APPLY_DELAY_MS);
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

    /** 点模板行「设置」→ 等抽屉可见。templateName 为候选名（如「API响应内容敏感数据泄露」） */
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

    /** 抽屉内按规则内容定位行；contentRe 为规则内容片段（如选中的标签名） */
    async expectRuleInDrawer(contentRe: string | RegExp) {
        await expect(this.drawerRuleRow(contentRe)).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    }

    async expectRuleNotInDrawer(contentRe: string | RegExp) {
        await expect(this.drawerRuleRow(contentRe)).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
    }

    async drawerRuleVisible(contentRe: string | RegExp): Promise<boolean> {
        return this.drawerRuleRow(contentRe).isVisible().catch(() => false);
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

    // ============ 新增/编辑规则弹窗 ============

    /**
     * 在「设置」抽屉内新增一条数据泄露规则（先幂等删除同描述规则）。
     * 返回新建规则的「规则内容」文本（用于后续定位/删除），或 null（环境无可用敏感/核心标签 → 调用方 skip）。
     */
    async createRuleInDrawer(
        templateName: string,
        rule: DataLeakageRuleMock
    ): Promise<string | null> {
        await this.openSettingsDrawer(templateName);
        await this.deleteRuleInDrawer(rule.ruleDesc).catch(() => undefined);
        await this.clickAddRuleInDrawer();
        const modal = this.modalRoot();
        const ok = await this.fillRuleForm(modal, rule);
        if (!ok) {
            await this.cancelModal(modal);
            await this.closeDrawer().catch(() => undefined);
            return null;
        }
        await this.submitModal(modal);
        // 新规则是抽屉详情表的最后一行（临时模板初始为空）；读其规则内容作为定位锚点
        const created = await this.readLastDrawerRuleContent();
        if (!created) {
            throw new Error(`createRuleInDrawer(${rule.ruleDesc}) 提交后抽屉未出现规则行`);
        }
        return created;
    }

    /** 填写规则弹窗：规则描述 / 风险等级 / 敏感数据标签(取首个可用) / [核心数据标签] / 白名单永久生效。
     *  返回 false 表示环境无可用敏感/核心标签（供调用方 skip）。 */
    async fillRuleForm(modal: Locator, rule: DataLeakageRuleMock): Promise<boolean> {
        // 弹窗打开后表单字段异步挂载（Form.create + addRuleItem dispatch），等核心字段就绪再填
        await expect(modal.locator('#policyDesc')).toBeVisible({ timeout: ASSERT_TIMEOUT });
        // 规则描述
        await this.fillFieldByIdOrLabels(modal, ['policyDesc'], [/规则描述|描述/], rule.ruleDesc);

        // 风险等级（必填）；选项来自后端 dic riskLevelV2，名称不可预知 → 取首个可用
        const riskOk = await this.selectFirstOptionByLabel(modal, /风险等级/);
        if (!riskOk) {
            return false;
        }
        // 选完风险等级后点一下别处收起下拉/失焦，避免影响后续敏感标签下拉展开
        await modal.locator('#policyDesc').first().click({ timeout: ACTION_TIMEOUT }).catch(() => undefined);

        // 敏感数据标签（TreeSelect，取首个可用叶子）；选不到 → 环境未就绪
        const labelOk = await this.tryPickFirstTreeLabel(modal, /敏感数据标签/);
        if (!labelOk) {
            return false;
        }

        // 核心数据标签（仅 141/142 模板的弹窗出现；取首个可用）
        if (rule.needsCoreLabel) {
            const coreOk = await this.tryPickFirstCoreLabel(modal);
            if (!coreOk) {
                return false;
            }
        }

        // 白名单生效时间：永久生效（默认已选，幂等点一次）
        await this.clickRadio(modal, /永久生效/);
        return true;
    }

    /** 表单校验：跳过 skipFillLabel 字段、其余按最小必填填好后提交，断言出现期望提示且弹窗仍在 */
    async expectValidationShown(
        rule: DataLeakageRuleMock,
        v: { skipFillLabel: RegExp; expectation: string }
    ) {
        await this.clickAddRuleInDrawer();
        const modal = this.modalRoot();
        // 弹窗打开后表单字段异步挂载，等核心字段就绪再填
        await expect(modal.locator('#policyDesc')).toBeVisible({ timeout: ASSERT_TIMEOUT });
        // 规则描述
        await this.fillFieldByIdOrLabels(modal, ['policyDesc'], [/规则描述|描述/], rule.ruleDesc);
        // 风险等级（除非该校验正是针对风险等级）
        if (!/风险等级/.test(v.skipFillLabel.source)) {
            await this.selectFirstOptionByLabel(modal, /风险等级/).catch(() => undefined);
        }
        // 敏感数据标签（除非该校验针对它）
        if (!/敏感数据标签/.test(v.skipFillLabel.source)) {
            await this.tryPickFirstTreeLabel(modal, /敏感数据标签/).catch(() => undefined);
        }
        await this.submitModalRaw(modal);
        // 校验提示在 .ant-form-explain（精确匹配，避免误命中下拉 placeholder 等「请选择」文案）
        await expect(
            modal
                .locator('.ant-form-explain, .ant-form-item-explain')
                .filter({ hasText: v.expectation })
                .first()
        ).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.cancelModal(modal);
    }

    /** 编辑规则：打开某规则编辑弹窗 → 改规则描述 → 保存。返回是否成功（false=保存未生效） */
    async editRuleDesc(contentRe: string | RegExp, newDesc: string): Promise<boolean> {
        const row = this.drawerRuleRow(contentRe);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const editBtn = await this.drawerRowAction(contentRe, /^编辑$/);
        await this.clickRowEl(editBtn);
        const modal = this.modalRoot();
        await expect(modal.locator('#policyDesc')).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.fillFieldByIdOrLabels(modal, ['policyDesc'], [/规则描述|描述/], newDesc);
        try {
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

    // ---- 通用 helper：逐字拷贝自 pages/strategy-template-data-masking.page.ts ----

    private fieldContainer(modal: Locator, labelPattern: RegExp): Locator {
        return modal
            .locator('.ant-form-item, .form-item, .ant-row')
            .filter({ hasText: labelPattern })
            .first();
    }

    private textInput(container: Locator): Locator {
        return container.locator('textarea, input:not([type="hidden"])').first();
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
            const input = this.textInput(container);
            if (!(await input.isVisible().catch(() => false))) {
                continue;
            }
            await input.fill(value, { timeout: ACTION_TIMEOUT });
            await expect(input).toHaveValue(value, { timeout: ASSERT_TIMEOUT });
            return true;
        }
        return false;
    }

    private async selectOption(modal: Locator, labels: RegExp[], optionText: string) {
        const selected = await this.trySelectOption(modal, labels, optionText);
        if (!selected) {
            const modalText = await this.modalDebugText(modal);
            throw new Error(
                `未找到可选择字段「${optionText}」：${labels.map(String).join(' / ')}；当前弹窗文本：${modalText}`
            );
        }
    }

    private async modalDebugText(modal: Locator): Promise<string> {
        const text = (await modal.innerText().catch(() => '无法读取弹窗文本'))
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 1000);
        const structure = await modal
            .evaluate((el) =>
                Array.from(el.querySelectorAll('.ant-form-item'))
                    .map((item) => {
                        const label =
                            item.querySelector('.ant-form-item-label')?.textContent?.trim() ?? '';
                        const control = item
                            .querySelector('.ant-form-item-control')
                            ?.innerHTML.replace(/\s+/g, ' ')
                            .trim()
                            .slice(0, 500);
                        return `${label}: ${control}`;
                    })
                    .join(' || ')
            )
            .catch(() => '无法读取弹窗结构');
        return `${text}；表单结构：${structure}`;
    }

    /** 打开某标签下的 Select 并选首个可用选项（用于选项名不可预知的后端 dic，如风险等级） */
    private async selectFirstOptionByLabel(modal: Locator, labelPattern: RegExp): Promise<boolean> {
        const container = this.fieldContainer(modal, labelPattern);
        if (!(await container.isVisible().catch(() => false))) return false;
        const select = container.locator('.ant-select').first();
        if (!(await select.isVisible().catch(() => false))) return false;
        await select.scrollIntoViewIfNeeded();
        await select.locator('.ant-select-selection, .ant-select-selector').first().click({
            timeout: ACTION_TIMEOUT,
        });
        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .last();
        if (!(await dropdown.isVisible({ timeout: ASSERT_TIMEOUT }).catch(() => false))) {
            return false;
        }
        const first = dropdown
            .locator(
                '.ant-select-dropdown-menu-item:not(.ant-select-dropdown-menu-item-disabled), .ant-select-item-option:not(.ant-select-item-option-disabled)'
            )
            .first();
        if (!(await first.isVisible().catch(() => false))) {
            await this.page.keyboard.press('Escape').catch(() => undefined);
            return false;
        }
        await first.click({ timeout: ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT }).catch(() => undefined);
        return true;
    }

    private async trySelectOption(modal: Locator, labels: RegExp[], optionText: string) {
        for (const label of labels) {
            const container = this.fieldContainer(modal, label);
            if (!(await container.isVisible().catch(() => false))) {
                continue;
            }
            const select = container.locator('.ant-select').first();
            if (!(await select.isVisible().catch(() => false))) {
                continue;
            }
            await select.scrollIntoViewIfNeeded();
            await select
                .locator('.ant-select-selection, .ant-select-selector')
                .first()
                .click({ timeout: ACTION_TIMEOUT });
            const dropdown = this.page
                .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
                .last();
            await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
            const searchInput = select.locator('input').first();
            if (await searchInput.isVisible().catch(() => false)) {
                await searchInput.fill(optionText, { timeout: ACTION_TIMEOUT }).catch(() => undefined);
            }
            const option = dropdown
                .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
                .filter({ hasText: optionText })
                .first();
            await expect(option).toBeVisible({ timeout: ASSERT_TIMEOUT });
            await option.click({ timeout: ACTION_TIMEOUT });
            await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
            return true;
        }
        return false;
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
            const errors = await modal
                .locator('.ant-form-explain, .ant-form-item-explain, .ant-form-item-with-help')
                .allInnerTexts()
                .then((ts) => ts.map((t) => t.replace(/\s+/g, ' ').trim()).join(' | '))
                .catch(() => '');
            throw new Error(`submitModal 提交后弹窗未关闭（校验未通过）。错误：${errors}\n${e}`);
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

    private async clickRadio(modal: Locator, pattern: RegExp) {
        const radio = modal.getByRole('radio', { name: pattern }).first();
        if (await radio.isVisible().catch(() => false)) {
            await radio.click({ timeout: ACTION_TIMEOUT });
            return;
        }
        const label = modal.locator('label').filter({ hasText: pattern }).first();
        if (await label.isVisible().catch(() => false)) {
            await label.click({ timeout: ACTION_TIMEOUT });
        }
    }

    // ---- 三层定位（新写）----

    /** 顶层模板表根：当前激活 tab 内的 .page-risk-strategy */
    private topRoot(): Locator {
        return this.page.locator('.ant-tabs-tabpane-active .page-risk-strategy').first();
    }

    /** 顶部「数据泄露策略总开关」（由详情页父级渲染，在 tab 内容上方） */
    private totalSwitch(): Locator {
        const label = this.page.getByText('数据泄露策略总开关').first();
        return label.locator('xpath=..').locator('.ant-switch').first();
    }

    private templateRow(templateName: string): Locator {
        return this.topRoot()
            .locator('tr.ant-table-row')
            .filter({ hasText: templateName })
            .first();
    }

    /**
     * 定位某模板行的操作链接（如「设置」）。
     * 操作列 fixed:right 时 antd 会把链接渲染到固定列副本行里，故按 data-row-key 跨主表/固定表取；
     * 且前端 `<a onClick>` 无 href → 无 role=link，故用标签 `a, button` + 文案匹配。
     */
    private async templateRowAction(templateName: string, action: RegExp): Promise<Locator> {
        const root = this.topRoot();
        const mainRow = this.templateRow(templateName);
        const key = await mainRow.getAttribute('data-row-key').catch(() => null);
        const scope = key ? root.locator(`tr[data-row-key="${key}"]`) : mainRow;
        return scope.locator('a, button').filter({ hasText: action }).first();
    }

    /** 抽屉详情表内定位某规则行的操作链接（编辑/删除）；同 templateRowAction 思路（data-row-key + 标签匹配） */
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

    /** 点击行内操作元素：固定列副本可能不稳，优先用 DOM click 直接触发 onClick，失败再 force click */
    private async clickRowEl(loc: Locator) {
        try {
            await loc.evaluate((el) => (el as HTMLElement).click());
        } catch {
            await loc.click({ timeout: ACTION_TIMEOUT, force: true });
        }
    }

    /** 「设置」抽屉根（antd Drawer 渲染在 body 末尾，不在 tabpane 内） */
    private drawerRoot(): Locator {
        return this.page.locator('.ant-drawer-right:not(.ant-drawer-hidden)').last();
    }

    /** 规则弹窗根（className="strategy-form"，antd v3 Modal 渲染在 body 末尾） */
    private modalRoot(): Locator {
        return this.page
            .locator('.ant-modal.strategy-form .ant-modal-content, .ant-modal-content')
            .filter({ hasText: /添加.*规则|编辑.*规则|规则描述|敏感数据标签/ })
            .last();
    }

    /** 抽屉详情表内按规则内容定位行 */
    private drawerRuleRow(contentRe: string | RegExp): Locator {
        return this.drawerRoot()
            .locator('tr.ant-table-row')
            .filter({ hasText: contentRe })
            .last();
    }

    /** 读取抽屉详情表最后一行的规则内容文本（作为新建规则的定位锚点） */
    private async readLastDrawerRuleContent(): Promise<string | null> {
        const rows = this.drawerRoot().locator('tr.ant-table-row');
        const count = await rows.count().catch(() => 0);
        if (count === 0) return null;
        const text = (await rows.last().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        return text.slice(0, 80) || null;
    }

    /** TreeSelect（敏感数据标签）取首个可勾选叶子节点；无可用节点返回 false。
     *  「敏感数据标签」表单项内含两个 select（首个=数据类型/敏感等级 切换器，末个=TreeSelect），
     *  直接定位末个 select 展开；该 antd 版本 li 类名是 ant-select-tree-treenode-switcher-open，用 role=treeitem。 */
    private async tryPickFirstTreeLabel(modal: Locator, labelPattern: RegExp): Promise<boolean> {
        const container = this.fieldContainer(modal, labelPattern);
        if (!(await container.isVisible().catch(() => false))) return false;
        const selects = container.locator('.ant-select');
        const selCount = await selects.count().catch(() => 0);
        if (selCount === 0) return false;
        // 从末个 select 往前找首个能展开为树的（跳过 数据类型/敏感等级 切换器）
        for (let i = selCount - 1; i >= 0; i--) {
            const select = selects.nth(i);
            if (!(await select.isVisible().catch(() => false))) continue;
            await select.scrollIntoViewIfNeeded();
            const trigger = select.locator('.ant-select-selection, .ant-select-selector').first();
            // 点开下拉（若上一步有其它下拉残留，首击可能只收起不展开 → 再点一次）
            await trigger.click({ timeout: ACTION_TIMEOUT });
            const dropdown = this.page
                .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
                .last();
            let hasTree = await dropdown
                .locator('.ant-select-tree-title')
                .first()
                .isVisible({ timeout: 1500 })
                .catch(() => false);
            if (!hasTree) {
                await trigger.click({ timeout: ACTION_TIMEOUT }).catch(() => undefined);
                await this.page.waitForTimeout(400);
                hasTree = await dropdown
                    .locator('.ant-select-tree-title')
                    .first()
                    .isVisible({ timeout: 1500 })
                    .catch(() => false);
            }
            if (!hasTree) {
                // 非树下拉：再点一次切换器收起，试前一个 select
                await select
                    .locator('.ant-select-selection, .ant-select-selector')
                    .first()
                    .click({ timeout: ACTION_TIMEOUT })
                    .catch(() => undefined);
                await this.page.waitForTimeout(200);
                continue;
            }
            // 取首个「checkbox 未禁用且有文案」的树节点并勾选；优先叶子节点
            const picked = await dropdown
                .evaluate((root) => {
                    const all = Array.from(root.querySelectorAll('li[role="treeitem"]'));
                    const leaves = all.filter(
                        (n) => !n.querySelector('.ant-select-tree-child-tree')
                    );
                    const pool = leaves.length ? leaves : all;
                    for (const node of pool) {
                        const cb = node.querySelector('.ant-select-tree-checkbox');
                        if (cb && cb.classList.contains('ant-select-tree-checkbox-disabled')) {
                            continue;
                        }
                        const title = node
                            .querySelector('.ant-select-tree-title')
                            ?.textContent?.replace(/\s+/g, ' ')
                            .trim();
                        if (title) {
                            (
                                node.querySelector(
                                    '.ant-select-tree-node-content-wrapper'
                                ) as HTMLElement
                            ).click();
                            return title;
                        }
                    }
                    return null;
                })
                .catch(() => null);
            await this.page.keyboard.press('Escape').catch(() => undefined);
            return !!picked;
        }
        return false;
    }

    /** 核心数据标签（Select 多选）取首个可用选项；无可用返回 false */
    private async tryPickFirstCoreLabel(modal: Locator): Promise<boolean> {
        const container = this.fieldContainer(modal, /核心数据标签/);
        if (!(await container.isVisible().catch(() => false))) return false;
        const select = container.locator('.ant-select').first();
        if (!(await select.isVisible().catch(() => false))) return false;
        await select.scrollIntoViewIfNeeded();
        await select.locator('.ant-select-selection, .ant-select-selector').first().click({
            timeout: ACTION_TIMEOUT,
        });
        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .last();
        if (!(await dropdown.isVisible({ timeout: ASSERT_TIMEOUT }).catch(() => false))) {
            return false;
        }
        const first = dropdown
            .locator(
                '.ant-select-dropdown-menu-item:not(.ant-select-dropdown-menu-item-disabled), .ant-select-item-option:not(.ant-select-item-option-disabled)'
            )
            .first();
        if (!(await first.isVisible().catch(() => false))) {
            await this.page.keyboard.press('Escape').catch(() => undefined);
            return false;
        }
        await first.click({ timeout: ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT }).catch(() => undefined);
        return true;
    }
}
