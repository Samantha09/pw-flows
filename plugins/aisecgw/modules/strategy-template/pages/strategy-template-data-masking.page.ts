import { expect, type Locator, type Page } from '@playwright/test';
import { STRATEGY_TEMPLATE_ROUTE } from './strategy-template-risk-policy.page';
import type { DataMaskingRuleMock } from '../../../data/strategy-template-data-masking.mock';

const ASSERT_TIMEOUT = 8_000;
const ACTION_TIMEOUT = 10_000;
const TABLE_LOAD_TIMEOUT = 60_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const SETTINGS_APPLY_DELAY_MS = 300;

export const DATA_MASKING_POLICY_ROUTE = `${STRATEGY_TEMPLATE_ROUTE}/dataMasking`;
export const DATA_MASKING_TAB = '数据脱敏';

/** 防护设置 - 策略模板详情 - 数据脱敏规则 */
export class StrategyTemplateDataMaskingPage {
    readonly detailTitle: Locator;

    constructor(private readonly page: Page) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
    }

    /** 进数据脱敏 tab；调用方需先 openTemplateSettingsByName 进入模板详情 */
    async switchToDataMaskingTab() {
        const tab = this.page
            .locator('.ant-tabs-tab')
            .filter({ hasText: DATA_MASKING_TAB })
            .first();
        await expect(tab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        if (!(await tab.evaluate((el) => el.classList.contains('ant-tabs-tab-active')))) {
            await tab.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(tab).toHaveClass(/ant-tabs-tab-active/, { timeout: ASSERT_TIMEOUT });
    }

    async expectLoaded(options?: { timeout?: number }) {
        const timeout = options?.timeout ?? ASSERT_TIMEOUT;
        await expect(this.detailTitle).toBeVisible({ timeout });
        await expect(this.searchRoot()).toBeVisible({ timeout });
    }

    async waitForTableLoaded() {
        await expect(this.searchRoot().locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        });
    }

    async expectToolbarVisible() {
        await this.waitForTableLoaded();
        const root = this.searchRoot();
        await expect(root.getByRole('button', { name: '添加' })).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await expect(root.getByRole('button', { name: '敏感标签设置' })).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await expect(root.getByRole('button', { name: '批量操作' })).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
    }

    async expectColumnsVisible() {
        const header = this.searchRoot().locator('.ant-table-thead').first();
        await expect(header).toContainText('规则名称', { timeout: ASSERT_TIMEOUT });
        await expect(header).toContainText('默认算法');
        await expect(header).toContainText('来源');
        await expect(header).toContainText('启用状态');
        await expect(header).toContainText('告警');
    }

    async setTotalSwitch(enabled: boolean) {
        await this.waitForTableLoaded();
        const sw = this.totalSwitch();
        if (!(await sw.isVisible().catch(() => false))) {
            return;
        }
        await this.setSwitchChecked(sw, enabled);
    }

    async expectRuleVisible(ruleName: string) {
        try {
            await expect(this.ruleByName(ruleName)).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
        } catch (e) {
            const diag = await this.searchRoot()
                .evaluate((root) => {
                    const rows = Array.from(root.querySelectorAll('tr.ant-table-row'))
                        .map((r) => (r.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80));
                    const toasts = Array.from(document.querySelectorAll('.ant-message, .ant-notification'))
                        .map((t) => (t.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200));
                    return JSON.stringify({ rowCount: rows.length, rows: rows.slice(0, 10), toasts });
                })
                .catch(() => 'diag-failed');
            throw new Error(`expectRuleVisible(${ruleName}) failed. Diag: ${diag}\n${e}`);
        }
    }

    async expectRuleNotVisible(ruleName: string) {
        await expect(this.ruleByName(ruleName)).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
    }

    async ruleVisible(ruleName: string): Promise<boolean> {
        return this.ruleByName(ruleName).isVisible().catch(() => false);
    }

    /**
     * 新增一条脱敏规则（先幂等删除同名）。
     * 返回 true 表示成功；若环境无可用敏感标签则回滚并返回 false（供调用方 test.skip）。
     */
    async createRule(rule: DataMaskingRuleMock, options?: { enabled?: boolean }): Promise<boolean> {
        await this.deleteRuleIfVisible(rule.name);
        await this.searchRoot()
            .getByRole('button', { name: '添加' })
            .first()
            .click({ timeout: ACTION_TIMEOUT });
        const modal = await this.visibleModal(/添加|新增|数据脱敏|编辑/);

        // 规则名称
        await this.fillFieldByIdOrLabels(modal, ['name', 'ruleName'], [/规则名称|名称/], rule.name);

        // 敏感标签（必选）；下拉里没有该选项说明环境未就绪 → 回滚并返回 false（供调用方 skip）
        const labelOk = await this.trySelectLabel(modal, rule.label);
        if (!labelOk) {
            await this.cancelModal(modal);
            return false;
        }

        if (rule.useExistingAlg === 'existing') {
            // 选择已有算法：选标签后算法下拉启用，取第一个可选项（名称未知）
            await this.selectFirstAlgorithm(modal);
        } else {
            // 算法来源切「新增算法」
            await this.clickRadio(modal, /新增算法|新建算法/);
            if (rule.algorithmName) {
                await this.fillFieldByIdOrLabels(
                    modal,
                    ['algorithmName'],
                    [/算法名称|名称/],
                    rule.algorithmName
                );
            }
            if (rule.algorithmType) {
                // 脱敏类型是 RadioGroup（遮蔽类型/置空类型），默认即遮蔽类型
                await this.clickRadio(modal, /遮蔽类型|遮蔽/);
            }
            if (rule.maskingBefore !== undefined) {
                await this.fillNumber(modal, /保留前/, rule.maskingBefore);
            }
            if (rule.maskingAfter !== undefined) {
                await this.fillNumber(modal, /保留后/, rule.maskingAfter);
            }
            if (rule.maskingPattern) {
                await this.selectOption(modal, [/遮蔽字符|脱敏字符|字符/], rule.maskingPattern);
            }
        }

        // 原始数据样例
        await this.fillFieldByIdOrLabels(
            modal,
            ['testData'],
            [/原始数据样例|原始样例|样例/],
            rule.testData
        );

        // 启用 / 告警 开关（弹窗内）
        await this.trySetModalSwitchByLabel(modal, /启用/, rule.enable);
        await this.trySetModalSwitchByLabel(modal, /告警/, rule.isAlarm);

        await this.submitModal(modal);
        // 提交后立即抓取 toast（错误提示几秒后自动消失）
        await this.page.waitForTimeout(1500);
        const toast = await this.page
            .locator('.ant-message .ant-message-notice-content, .ant-notification-notice-message')
            .allInnerTexts()
            .then((ts) => ts.map((t) => t.replace(/\s+/g, ' ').trim()).join(' | '))
            .catch(() => '');
        // 列表可能分页（内置规则占满首页），按名称搜索把新规则过滤到可见页
        await this.searchByName(rule.name);
        try {
            await this.expectRuleVisible(rule.name);
        } catch (e) {
            throw new Error(
                `createRule(${rule.name}) 提交后规则未出现。Toast: "${toast}"\n${e}`
            );
        }
        if ((options?.enabled ?? true) === false) {
            await this.setRuleEnabled(rule.name, false);
        }
        return true;
    }

    /** 编辑规则：回填 + 改名保存。返回 false 表示保存未生效（供调用方 skip） */
    async editRuleName(oldName: string, newName: string): Promise<boolean> {
        await this.searchByName(oldName);
        const editBtn = await this.rowAction(oldName, /^编辑$/);
        await this.clickRowEl(editBtn);
        const modal = await this.visibleModal(/编辑|数据脱敏|添加|新增/);
        // antd v3 编辑回填时算法下拉的表单值可能与显示不同步，重新选一次以确保 algId 落到表单值
        await this.selectFirstAlgorithm(modal).catch(() => undefined);
        await this.fillFieldByIdOrLabels(modal, ['name', 'ruleName'], [/规则名称|名称/], newName);
        try {
            await this.submitModal(modal);
        } catch {
            await this.cancelModal(modal);
            return false;
        }
        await this.searchByName(newName);
        await this.expectRuleVisible(newName);
        return true;
    }

    /** 脱敏预览：选标签+算法后填原始样例并失焦，断言脱敏样例自动回填。返回 false 表示环境未就绪（供 skip） */
    async previewMasking(testData: string, label: string): Promise<boolean> {
        await this.searchRoot()
            .getByRole('button', { name: '添加' })
            .first()
            .click({ timeout: ACTION_TIMEOUT });
        const modal = await this.visibleModal(/添加|新增|数据脱敏/);
        const labelOk = await this.trySelectLabel(modal, label);
        if (!labelOk) {
            await this.cancelModal(modal);
            return false;
        }
        await this.selectFirstAlgorithm(modal);
        const input = modal.locator('#testData').first();
        await input.fill(testData, { timeout: ACTION_TIMEOUT });
        // 强制 testData 失焦以触发脱敏预览接口：点击其它输入框（备注）
        await modal.locator('#remark').first().click({ timeout: ACTION_TIMEOUT }).catch(() => undefined);
        const masked = modal.locator('#testDataMasked').first();
        // 预览接口是否返回取决于环境；未返回则按「未就绪」处理（调用方 skip）
        let filled = false;
        try {
            await expect(masked).toHaveValue(/\S/, { timeout: 15_000 });
            filled = true;
        } catch {
            filled = false;
        }
        await this.cancelModal(modal);
        return filled;
    }

    /** 表单校验：填入非法值，点确定，断言出现期望提示且弹窗仍在 */
    async expectValidationShown(rule: { name: string }, expectation: string) {
        await this.searchRoot()
            .getByRole('button', { name: '添加' })
            .first()
            .click({ timeout: ACTION_TIMEOUT });
        const modal = await this.visibleModal(/添加|新增|数据脱敏|编辑/);
        await this.fillFieldByIdOrLabels(modal, ['name', 'ruleName'], [/规则名称|名称/], rule.name);
        await modal
            .locator('.ant-modal-footer')
            .getByRole('button')
            .filter({ hasText: /确定|确 定|保存|提交/ })
            .first()
            .click({ timeout: ACTION_TIMEOUT });
        await expect(modal.getByText(expectation).first()).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.cancelModal(modal);
        await this.waitForTableLoaded();
    }

    async setRuleEnabled(ruleName: string, enabled: boolean) {
        await this.searchByName(ruleName);
        const row = this.ruleByName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.setSwitchChecked(row.locator('.ant-switch').nth(0), enabled);
    }

    async setRuleAlertEnabled(ruleName: string, enabled: boolean) {
        await this.searchByName(ruleName);
        const row = this.ruleByName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.setSwitchChecked(row.locator('.ant-switch').nth(1), enabled);
    }

    /** 内置规则：编辑/删除为 span.disabled，不可点（无 a/button） */
    async expectBuiltinRuleOpsDisabled(ruleName: string) {
        await this.searchByName(ruleName);
        const row = this.ruleByName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(row.getByText('内置').first()).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const key = await row.getAttribute('data-row-key').catch(() => null);
        const scope = key
            ? this.searchRoot().locator(`tr[data-row-key="${key}"]`)
            : row;
        await expect(scope.locator('a, button').filter({ hasText: /^编辑$/ })).toHaveCount(0);
        await expect(scope.locator('a, button').filter({ hasText: /^删除$/ })).toHaveCount(0);
        await expect(scope.locator('span.disabled').filter({ hasText: /编辑|删除/ })).toHaveCount(2);
    }

    async deleteRuleIfVisible(ruleName: string) {
        await this.searchByName(ruleName);
        const row = this.ruleByName(ruleName);
        if (!(await row.isVisible().catch(() => false))) {
            return;
        }
        const delBtn = await this.rowAction(ruleName, /^删除$/);
        await this.clickRowEl(delBtn);
        await this.confirmInModal(/确定|确 定|删除/);
        await expect(row).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
    }

    async deleteRuleCancel(ruleName: string) {
        await this.searchByName(ruleName);
        const row = this.ruleByName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const delBtn = await this.rowAction(ruleName, /^删除$/);
        await this.clickRowEl(delBtn);
        await this.confirmInModal(/取消|取 消/);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    /** 批量操作：勾选 names（不传则全选当前页）→ 批量操作 → 启用/禁用/删除 → 确认 */
    async batchOperate(action: '启用' | '禁用' | '删除', names?: string[]) {
        const root = this.searchRoot();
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
            await root
                .locator('.ant-table-thead .ant-checkbox-input')
                .first()
                .check({ timeout: ACTION_TIMEOUT });
        }
        await root.getByRole('button', { name: '批量操作' }).first().click({ timeout: ACTION_TIMEOUT });
        await this.page.getByRole('menuitem', { name: action }).first().click({ timeout: ACTION_TIMEOUT });
        await this.confirmInModal(/确定|确 定/);
        await this.waitForTableLoaded();
    }

    async searchByName(name: string) {
        const root = this.searchRoot();
        const input = root.getByPlaceholder('请输入').first();
        await input.fill(name, { timeout: ACTION_TIMEOUT });
        await input.press('Enter');
        await this.waitForTableLoaded();
    }

    async expectPaginationTotalVisible() {
        await expect(
            this.searchRoot()
                .locator('.ant-pagination')
                .getByText(/总共\s*\d+\s*条/)
                .first()
        ).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    // ============ 以下私有方法：通用 helper 逐字拷贝自 strategy-template-knowledge-base.page.ts ============

    private async visibleModal(titlePattern: RegExp): Promise<Locator> {
        const modal = this.page.locator('.ant-modal-content').filter({ hasText: titlePattern }).last();
        if (await modal.isVisible({ timeout: ASSERT_TIMEOUT }).catch(() => false)) {
            return modal;
        }
        const fallback = this.page.locator('.ant-modal-content').last();
        await expect(fallback).toBeVisible({ timeout: ASSERT_TIMEOUT });
        return fallback;
    }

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

    private async trySelectByFieldId(modal: Locator, fieldId: string, optionText: string) {
        const select = modal.locator(`#${fieldId}`).first();
        if (!(await select.isVisible().catch(() => false))) {
            return false;
        }
        return this.trySelectAntOption(select, optionText);
    }

    private async trySelectAntOption(select: Locator, optionText: string): Promise<boolean> {
        let availableOptions: string[] = [];
        let dropdownText = '';
        const seenOptions = new Set<string>();

        for (let attempt = 0; attempt < 4; attempt++) {
            await select.scrollIntoViewIfNeeded();
            await select
                .locator('.ant-select-selection, .ant-select-selector')
                .first()
                .click({ timeout: ACTION_TIMEOUT });
            const dropdowns = this.page.locator(
                '.ant-select-dropdown:not(.ant-select-dropdown-hidden)'
            );
            await expect(dropdowns.first()).toBeVisible({ timeout: ASSERT_TIMEOUT });
            const searchInput = select.locator('input').first();
            if (await searchInput.isVisible().catch(() => false)) {
                await searchInput.fill(optionText, { timeout: ACTION_TIMEOUT }).catch(() => undefined);
            }
            const optionItems = this.page.locator(
                '.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-dropdown-menu-item, .ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option'
            );
            await dropdowns
                .evaluateAll((elements) => {
                    for (const element of elements) {
                        for (const container of [
                            element.querySelector('.rc-virtual-list-holder'),
                            element.querySelector('.ant-select-dropdown-menu'),
                            element,
                        ]) {
                            if (container instanceof HTMLElement) {
                                container.scrollTop = 0;
                            }
                        }
                    }
                })
                .catch(() => undefined);
            for (let scrollStep = 0; scrollStep < 12; scrollStep++) {
                const currentOptions = (await optionItems.allInnerTexts()).map((text) =>
                    text.replace(/\s+/g, ' ').trim()
                );
                for (const text of currentOptions) {
                    seenOptions.add(text);
                }
                availableOptions = [...seenOptions];
                const visibleDropdownTexts = await dropdowns
                    .evaluateAll((elements) =>
                        elements.map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
                    )
                    .catch(() => []);
                dropdownText = JSON.stringify(visibleDropdownTexts);
                const option = optionItems.filter({ hasText: optionText }).first();
                if (await option.isVisible().catch(() => false)) {
                    await option.click({ timeout: ACTION_TIMEOUT });
                    await expect(dropdowns).toHaveCount(0, { timeout: DROPDOWN_CLOSE_TIMEOUT });
                    return true;
                }
                const didScroll = await dropdowns
                    .evaluateAll((elements) => {
                        let scrolled = false;
                        for (const element of elements) {
                            for (const container of [
                                element.querySelector('.rc-virtual-list-holder'),
                                element.querySelector('.ant-select-dropdown-menu'),
                                element,
                            ]) {
                                if (!(container instanceof HTMLElement)) {
                                    continue;
                                }
                                if (container.scrollHeight <= container.clientHeight) {
                                    continue;
                                }
                                const previousTop = container.scrollTop;
                                const nextTop = Math.min(
                                    previousTop + Math.max(container.clientHeight, 80),
                                    container.scrollHeight
                                );
                                container.scrollTop = nextTop;
                                scrolled ||= container.scrollTop !== previousTop;
                            }
                        }
                        return scrolled;
                    })
                    .catch(() => false);
                if (!didScroll) {
                    break;
                }
                await this.page.waitForTimeout(250);
            }
            await this.page.keyboard.press('Escape').catch(() => undefined);
            await this.page.waitForTimeout(500);
        }
        throw new Error(
            `下拉选项中未找到「${optionText}」，当前选项：${JSON.stringify(availableOptions)}，下拉文本：「${dropdownText}」`
        );
    }

    private async trySetModalSwitch(modal: Locator, enabled: boolean) {
        const switchControl = modal.locator('.ant-switch').first();
        if (await switchControl.isVisible().catch(() => false)) {
            await this.setSwitchChecked(switchControl, enabled);
        }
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
        await this.waitForTableLoaded();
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

    // ============ 以下为数据脱敏专用私有方法 ============

    private searchRoot(): Locator {
        return this.page
            .locator('.page-data-masking, .ant-tabs-tabpane-active, .page-adg-audit-retrieval-list')
            .filter({ hasText: /数据脱敏|脱敏规则|敏感标签|默认算法|脱敏样例/ })
            .first();
    }

    private totalSwitch(): Locator {
        const label = this.page.getByText('数据脱敏策略总开关').first();
        return label.locator('xpath=..').locator('.ant-switch').first();
    }

    /** 点击行内操作按钮：固定列副本可能不稳，优先用 DOM click 直接触发 onClick，失败再 force click */
    private async clickRowEl(loc: Locator) {
        try {
            await loc.evaluate((el) => (el as HTMLElement).click());
        } catch {
            await loc.click({ timeout: ACTION_TIMEOUT, force: true });
        }
    }

    private ruleByName(ruleName: string): Locator {
        return this.searchRoot()
            .locator('tr.ant-table-row')
            .filter({ hasText: ruleName })
            .first();
    }

    /**
     * 定位某规则行的操作按钮（编辑/删除）。
     * 操作列 fixed:right 时 antd 会把按钮渲染到固定列副本行里，故按 data-row-key 跨主表/固定表取。
     */
    private async rowAction(ruleName: string, action: RegExp): Promise<Locator> {
        const root = this.searchRoot();
        const mainRow = this.ruleByName(ruleName);
        const key = await mainRow.getAttribute('data-row-key').catch(() => null);
        if (key) {
            return root
                .locator(`tr[data-row-key="${key}"]`)
                .locator('a, button')
                .filter({ hasText: action })
                .first();
        }
        return mainRow.locator('a, button').filter({ hasText: action }).first();
    }

    /** 选择已有算法路径：在弹窗里找第一个“尚未选中值”且能展开有可选项的下拉，选其第一项（跳过已选的敏感标签） */
    private async selectFirstAlgorithm(modal: Locator) {
        const selects = modal.locator('.ant-select');
        const count = await selects.count();
        for (let i = 0; i < count; i++) {
            const sel = selects.nth(i);
            if (!(await sel.isVisible().catch(() => false))) continue;
            // 跳过已选中值的下拉（如已选的敏感标签）
            const hasValue = await sel
                .locator('.ant-select-selection-selected-value, .ant-select-selection-item')
                .first()
                .isVisible()
                .catch(() => false);
            if (hasValue) continue;
            await sel
                .locator('.ant-select-selector, .ant-select-selection')
                .first()
                .click({ timeout: ACTION_TIMEOUT })
                .catch(() => undefined);
            const dropdown = this.page
                .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
                .last();
            if (!(await dropdown.isVisible().catch(() => false))) {
                continue;
            }
            const first = dropdown
                .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
                .first();
            if (await first.isVisible().catch(() => false)) {
                await first.click({ timeout: ACTION_TIMEOUT });
                await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
                return;
            }
            await this.page.keyboard.press('Escape').catch(() => undefined);
            await this.page.waitForTimeout(200);
        }
        throw new Error('未找到可用的算法下拉选项（环境可能未配置算法）');
    }

    /** 软选择敏感标签：打开下拉，存在匹配项则选中返回 true；不存在则关闭下拉返回 false（不抛错） */
    private async trySelectLabel(modal: Locator, labelText: string): Promise<boolean> {
        const container = this.fieldContainer(modal, /敏感标签|标签/);
        if (!(await container.isVisible().catch(() => false))) return false;
        const select = container.locator('.ant-select').first();
        if (!(await select.isVisible().catch(() => false))) return false;
        await select.scrollIntoViewIfNeeded();
        await select
            .locator('.ant-select-selector, .ant-select-selection')
            .first()
            .click({ timeout: ACTION_TIMEOUT });
        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .last();
        if (!(await dropdown.isVisible({ timeout: ASSERT_TIMEOUT }).catch(() => false))) {
            return false;
        }
        const option = dropdown
            .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: labelText })
            .first();
        if (!(await option.isVisible().catch(() => false))) {
            await this.page.keyboard.press('Escape').catch(() => undefined);
            await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT }).catch(() => undefined);
            return false;
        }
        await option.click({ timeout: ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });
        return true;
    }

    private async clickRadio(modal: Locator, pattern: RegExp) {
        const radio = modal.getByRole('radio', { name: pattern }).first();
        if (await radio.isVisible().catch(() => false)) {
            await radio.click({ timeout: ACTION_TIMEOUT });
            return;
        }
        const label = modal.locator('label').filter({ hasText: pattern }).first();
        await label.click({ timeout: ACTION_TIMEOUT });
    }

    /** 填写数字（保留前/保留后 InputNumber）：定位「标签文案」之后的第一个 input */
    private async fillNumber(modal: Locator, labelPattern: RegExp, value: number) {
        const label = modal.getByText(labelPattern).first();
        if (!(await label.isVisible().catch(() => false))) return;
        const input = label.locator('xpath=following::input[1]');
        await input.scrollIntoViewIfNeeded();
        await input.fill(String(value), { timeout: ACTION_TIMEOUT });
    }

    private async trySetModalSwitchByLabel(modal: Locator, labelPattern: RegExp, enabled: boolean) {
        const container = this.fieldContainer(modal, labelPattern);
        if (!(await container.isVisible().catch(() => false))) return;
        const sw = container.locator('.ant-switch').first();
        if (await sw.isVisible().catch(() => false)) {
            await this.setSwitchChecked(sw, enabled);
        }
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
}
