import { expect, type Locator, type Page } from '@playwright/test';
import { STRATEGY_TEMPLATE_ROUTE } from './strategy-template-risk-policy.page';
import type { AccessControlActiveKey, AccessControlRuleMock } from '../../../data/strategy-template-access-control.mock';
import { ACCESS_CONTROL_SUB_TAB } from '../../../data/strategy-template-access-control.mock';

const ASSERT_TIMEOUT = 8_000;
const ACTION_TIMEOUT = 10_000;
const TABLE_LOAD_TIMEOUT = 60_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const SETTINGS_APPLY_DELAY_MS = 300;

export const ACCESS_CONTROL_POLICY_ROUTE = `${STRATEGY_TEMPLATE_ROUTE}/accessControl`;
export const ACCESS_CONTROL_TAB = '访问控制';

/** 防护设置 - 策略模板详情 - 访问控制（InterfaceProtect：3 个子 tab，每个子 tab 平铺表格 + 新增/编辑弹窗）。
 *  三子 tab（基础访问控制 / 黑名单 / 流控）共用同一 Table 组件，靠 activeKey 区分 → 一类通吃，方法按 activeKey 参数化。 */
export class StrategyTemplateAccessControlPage {
    readonly detailTitle: Locator;

    constructor(private readonly page: Page) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
    }

    // ============ 进 tab / 加载 ============

    /** 进「访问控制」外层 tab；调用方需先 openTemplateSettingsByName 进入模板详情 */
    async switchToAccessControlTab() {
        const tab = this.page.locator('.ant-tabs-tab').filter({ hasText: ACCESS_CONTROL_TAB }).first();
        await expect(tab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        if (!(await tab.evaluate((el) => el.classList.contains('ant-tabs-tab-active')))) {
            await tab.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(tab).toHaveClass(/ant-tabs-tab-active/, { timeout: ASSERT_TIMEOUT });
    }

    /** 切到指定子 tab（基础访问控制 / 黑名单 / 流控） */
    async switchToTab(activeKey: AccessControlActiveKey) {
        await this.switchToAccessControlTab();
        const label = ACCESS_CONTROL_SUB_TAB[activeKey];
        const subTab = this.root().locator('.t-page-tab .ant-tabs-tab').filter({ hasText: label }).first();
        await expect(subTab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        if (!(await subTab.evaluate((el) => el.classList.contains('ant-tabs-tab-active')))) {
            await subTab.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(subTab).toHaveClass(/ant-tabs-tab-active/, { timeout: ASSERT_TIMEOUT });
        await this.waitForTableLoaded();
    }

    async expectLoaded(options?: { timeout?: number }) {
        const timeout = options?.timeout ?? ASSERT_TIMEOUT;
        await expect(this.detailTitle).toBeVisible({ timeout });
        await expect(this.root()).toBeVisible({ timeout });
    }

    async waitForTableLoaded() {
        await expect(this.activePane().locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        });
    }

    // ============ 顶层表格 ============

    async expectToolbarVisible() {
        await this.waitForTableLoaded();
        const pane = this.activePane();
        await expect(pane.getByRole('button', { name: '添加' })).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await expect(pane.getByRole('button', { name: '更多操作' })).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
    }

    async expectColumnsVisible(activeKey: AccessControlActiveKey) {
        const header = this.activePane().locator('.ant-table-thead').first();
        await expect(header).toContainText('规则名称', { timeout: ASSERT_TIMEOUT });
        await expect(header).toContainText('状态');
        await expect(header).toContainText('操作');
        if (activeKey === 'accessControl') {
            await expect(header).toContainText('优先级');
            await expect(header).toContainText('防护');
        }
        // 黑名单/流控：应用列默认不在 checkedColumns 内（不展示），仅校验共有列即可
    }

    async setEnable(name: string, enabled: boolean) {
        const row = this.ruleRow(name);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.setSwitchChecked(row.locator('.ant-switch').nth(0), enabled);
    }

    async setAlarm(name: string, enabled: boolean) {
        const row = this.ruleRow(name);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.setSwitchChecked(row.locator('.ant-switch').nth(1), enabled);
    }

    /** 防护措施下拉（LazyActionSelect，仅 accessControl）：放行 / 阻断 */
    async setAction(name: string, action: '放行' | '阻断') {
        const row = this.ruleRow(name);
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

    /** 批量操作：勾选 names → 更多操作 → 启用/停用 → 确认 */
    async batchOperate(action: '启用' | '停用', names: string[]) {
        const pane = this.activePane();
        for (const name of names) {
            // 选择列 fixed:left → 覆盖层在主表之上；点 .ant-checkbox-wrapper 的最后一份（覆盖层那份，真正可点）
            await pane
                .locator('tr.ant-table-row')
                .filter({ hasText: name })
                .locator('.ant-checkbox-wrapper')
                .last()
                .click({ timeout: ACTION_TIMEOUT });
        }
        // 「更多操作」hover 触发 Dropdown → hover 展开后用 CSS 定位菜单项（antd v3 菜单项不一定是 role=menuitem）
        const moreBtn = pane.getByRole('button', { name: '更多操作' }).first();
        await moreBtn.hover({ timeout: ACTION_TIMEOUT });
        const item = this.page.locator('.ant-dropdown-menu-item').filter({ hasText: action }).first();
        await expect(item).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await item.click({ timeout: ACTION_TIMEOUT });
        await this.confirmInModal(/确定|确 定/);
        await this.waitForTableLoaded();
    }

    async searchByName(name: string) {
        const pane = this.activePane();
        const input = pane.getByPlaceholder('请输入').first();
        await input.fill(name, { timeout: ACTION_TIMEOUT });
        await input.press('Enter');
        await this.waitForTableLoaded();
    }

    /** 分页区可见（不强求「总共 N 条」文案——0 结果时该文案可能不渲染） */
    async expectPaginationVisible() {
        await expect(this.activePane().locator('.ant-pagination').first()).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
    }

    async expectRuleInTable(name: string) {
        await expect(this.ruleRow(name)).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    }

    async expectRuleNotInTable(name: string) {
        await expect(this.ruleRow(name)).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
    }

    async ruleVisible(name: string): Promise<boolean> {
        return this.ruleRow(name).isVisible().catch(() => false);
    }

    // ============ 新增/编辑弹窗 ============

    /** 新增规则：点「新增」→ 填名称(+描述+子tab特有) → 保存。返回是否成功 */
    async createRule(activeKey: AccessControlActiveKey, rule: AccessControlRuleMock): Promise<boolean> {
        await this.openCreateModal();
        const modal = this.modalRoot();
        const ok = await this.fillRuleForm(activeKey, modal, rule);
        if (!ok) {
            await this.cancelModal(modal);
            return false;
        }
        try {
            await this.submitModal(modal);
        } catch {
            return false;
        }
        await this.waitForTableLoaded();
        return this.ruleVisible(rule.name);
    }

    /** 编辑规则：打开编辑弹窗 → 改规则描述 → 保存。返回是否成功 */
    async editRuleRemark(name: string, newRemark: string): Promise<boolean> {
        const editBtn = await this.ruleAction(name, /^编辑$/);
        await this.clickRowEl(editBtn);
        const modal = this.modalRoot();
        await this.fillRuleFormWait(modal);
        await this.fillFieldByLabel(modal, /规则描述/, newRemark);
        try {
            await this.submitModal(modal);
        } catch {
            await this.cancelModal(modal);
            return false;
        }
        return true;
    }

    /** 重新打开编辑弹窗，读取规则描述回填值后取消 */
    async readRuleRemark(name: string): Promise<string> {
        const editBtn = await this.ruleAction(name, /^编辑$/);
        await this.clickRowEl(editBtn);
        const modal = this.modalRoot();
        await this.fillRuleFormWait(modal);
        const container = this.fieldContainer(modal, /规则描述/);
        const value = await container
            .locator('textarea, input:not([type="hidden"])')
            .first()
            .inputValue({ timeout: ACTION_TIMEOUT });
        await this.cancelModal(modal);
        return value;
    }

    /** 重新打开编辑弹窗，读取规则条件（选项/逻辑符/值）后取消 */
    async readRuleConditions(
        name: string
    ): Promise<import('../../../data/strategy-template-access-control.mock').AccessControlConditionMock[]> {
        const editBtn = await this.ruleAction(name, /^编辑$/);
        await this.clickRowEl(editBtn);
        const modal = this.modalRoot();
        await this.fillRuleFormWait(modal);
        const panel = modal.locator('.ant-form-item, .form-item').filter({ hasText: /规则条件/ }).first();

        // 按条件行容器遍历；每行至少两个 ant-select（条件选项 + 逻辑符），值可能是 textarea 或第三个 select
        let rows = panel.locator('.condition-box').filter({ has: this.page.locator('.ant-select') });
        let rowCount = await rows.count();
        if (rowCount === 0) {
            rows = panel.locator('.ant-row').filter({ has: this.page.locator('.ant-select') });
            rowCount = await rows.count();
        }
        const conditions: import('../../../data/strategy-template-access-control.mock').AccessControlConditionMock[] = [];

        for (let i = 0; i < rowCount; i++) {
            const row = rows.nth(i);
            const rowSelects = row.locator('.ant-select');
            if ((await rowSelects.count()) < 2) continue;

            const option = await rowSelects
                .nth(0)
                .locator('.ant-select-selection-selected-value')
                .innerText()
                .catch(() => '');
            const operator = await rowSelects
                .nth(1)
                .locator('.ant-select-selection-selected-value')
                .innerText()
                .catch(() => '');

            // 值：textarea 优先，否则尝试第三个 select
            let value = '';
            const textbox = row.getByRole('textbox', { name: '请输入，多个以换行分隔' });
            if (await textbox.isVisible().catch(() => false)) {
                value = await textbox.inputValue().catch(() => '');
            } else {
                // 值可能是第三个 ant-select（标签/账号组/区域等）：通过整格的可见文本读取
                const valueSelect = rowSelects.nth(2);
                if ((await valueSelect.count()) > 0 && (await valueSelect.isVisible().catch(() => false))) {
                    value = await valueSelect.innerText().catch(() => '');
                    // innerText 可能包含 placeholder「请选择」，此时认为未读到有效值
                    if (value.trim() === '请选择') {
                        value = '';
                    }
                }
            }

            conditions.push({
                option: option.trim(),
                operator: operator.trim(),
                value: value.trim(),
            });
        }
        await this.cancelModal(modal);
        return conditions;
    }

    /** 删除规则：点删除 → 确认 → 行消失。返回是否曾找到并删除 */
    async deleteRule(name: string): Promise<boolean> {
        const row = this.ruleRow(name);
        if (!(await row.isVisible().catch(() => false))) {
            return false;
        }
        const delBtn = await this.ruleAction(name, /^删除$/);
        await this.clickRowEl(delBtn);
        await this.confirmInModal(/确定|确 定|删除/);
        await expect(row).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
        return true;
    }

    /** 删除规则（取消）：点删除 → 取消 → 行仍在 */
    async deleteRuleCancel(name: string) {
        const row = this.ruleRow(name);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const delBtn = await this.ruleAction(name, /^删除$/);
        await this.clickRowEl(delBtn);
        await this.confirmInModal(/取消|取 消/);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    /** 校验：不填名称直接提交，断言出现「请输入」且弹窗仍在 */
    async expectValidationShown(activeKey: AccessControlActiveKey, v: { skipFillLabel: RegExp; expectation: string }) {
        await this.openCreateModal();
        const modal = this.modalRoot();
        // 名称留空，其余字段保持默认；直接提交
        await this.submitModalRaw(modal);
        await expect(
            modal
                .locator('.ant-form-explain, .ant-form-item-explain')
                .filter({ hasText: v.expectation })
                .first()
        ).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.cancelModal(modal);
    }

    /** 幂等删除同名规则（CRUD 前置清理用） */
    async deleteRuleIfExists(name: string) {
        await this.waitForTableLoaded();
        if (await this.ruleVisible(name)) {
            await this.deleteRule(name).catch(() => undefined);
        }
    }

    /** 读取当前表格中所有「优先级」列的数值 */
    async readExistingPriorities(): Promise<number[]> {
        await this.waitForTableLoaded();
        const pane = this.activePane();
        const headers = await pane
            .locator('.ant-table-thead th, .ant-table-thead .ant-table-cell')
            .allInnerTexts();
        const priorityIndex = headers.findIndex((h) => h.includes('优先级'));
        if (priorityIndex < 0) {
            return [];
        }
        const cells = await pane
            .locator(`.ant-table-tbody tr.ant-table-row td:nth-child(${priorityIndex + 1})`)
            .allInnerTexts();
        return cells
            .map((t) => parseInt(t.trim(), 10))
            .filter((n) => !isNaN(n));
    }

    /** 清掉当前子 tab 里所有 e2e_ 前缀的残留规则（防止被 kill 的历史运行留下「全拦截」规则毒化代理）。
     *  只读当前页可见行、按名删除；返回清理条数。 */
    async deleteE2eRules(activeKey: AccessControlActiveKey): Promise<number> {
        await this.switchToTab(activeKey);
        await this.waitForTableLoaded();
        const texts = await this.activePane()
            .locator('tr.ant-table-row')
            .allTextContents()
            .catch(() => [] as string[]);
        const names = [...new Set(texts.flatMap((t) => t.match(/e2e_[A-Za-z0-9_]+/g) || []))];
        let n = 0;
        for (const name of names) {
            if (await this.deleteRule(name).catch(() => false)) n++;
        }
        return n;
    }

    // ============ 以下私有方法 ============

    private async openCreateModal() {
        await this.waitForTableLoaded();
        const pane = this.activePane();
        await pane.getByRole('button', { name: '添加' }).first().click({ timeout: ACTION_TIMEOUT });
        await expect(this.modalRoot()).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    /** 填写新增/编辑弹窗：规则名称(必填) + 规则描述 + 子 tab 特有必填项。
     *  返回 false 表示环境未就绪（目前总返回 true；保留接口对齐 data-leakage）。 */
    private async fillRuleForm(
        activeKey: AccessControlActiveKey,
        modal: Locator,
        rule: AccessControlRuleMock
    ): Promise<boolean> {
        await this.fillRuleFormWait(modal);
        await this.fillFieldByLabel(modal, /规则名称/, rule.name);
        if (rule.remark) {
            await this.fillFieldByLabel(modal, /规则描述/, rule.remark);
        }
        // 基础访问控制：防护措施 / 优先级 / 生效时间 / 规则条件
        if (activeKey === 'accessControl') {
            if (rule.protection) {
                // 弹窗内防护措施是单选：value 1=放行，5=阻断（来自实际 DOM）
                const value = rule.protection === 'block' ? '5' : '1';
                await this.fillRadioByValue(modal, /防护措施/, value);
            }
            if (rule.priority) {
                await this.fillFieldByLabel(modal, /优先级/, rule.priority);
            }
            if (rule.effectiveTime) {
                // value 1=永久，2=自定义
                const value = rule.effectiveTime === 'permanent' ? '1' : '2';
                await this.fillRadioByValue(modal, /生效时间/, value);
            }
            if (rule.conditions && rule.conditions.length > 0) {
                await this.fillConditions(modal, rule.conditions);
            }
        }
        // 流控：默认「吞吐量」需填总速率阈值（ThresholdTO 复合组件，DOM 不可预知）→ 切「延迟节流」只填「请求间隔」
        if (activeKey === 'networkTraffic') {
            await this.clickRadio(modal, /延迟/);
            const container = this.fieldContainer(modal, /请求间隔/);
            const num = container.locator('.ant-input-number-input, input').first();
            await num.fill('10', { timeout: ACTION_TIMEOUT });
        }
        return true;
    }

    /** 弹窗打开后表单字段异步挂载（Form.create），等核心字段就绪再填 */
    private async fillRuleFormWait(modal: Locator) {
        await expect(this.fieldContainer(modal, /规则名称/)).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    private async fillFieldByLabel(modal: Locator, label: RegExp, value: string) {
        const container = this.fieldContainer(modal, label);
        const input = container
            .locator('textarea, input:not([type="hidden"]), .ant-input-number-input')
            .first();
        if (await input.isVisible().catch(() => false)) {
            await input.fill(value, { timeout: ACTION_TIMEOUT });
            await expect(input).toHaveValue(value, { timeout: ASSERT_TIMEOUT });
            return;
        }
        throw new Error(`未找到可填写字段：${label}`);
    }

    // ---- 通用 helper：逐字拷贝自 strategy-template-data-leakage.page.ts ----

    private fieldContainer(modal: Locator, labelPattern: RegExp): Locator {
        return modal
            .locator('.ant-form-item, .form-item, .ant-row')
            .filter({ hasText: labelPattern })
            .first();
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

    private async fillConditions(
        modal: Locator,
        conditions: import('../../../data/strategy-template-access-control.mock').AccessControlConditionMock[]
    ) {
        const conditionPanel = modal.locator('.ant-form-item, .form-item').filter({ hasText: /规则条件/ }).first();
        const addBtn = conditionPanel.getByText('添加', { exact: true }).first();
        for (const condition of conditions) {
            await addBtn.click({ timeout: ACTION_TIMEOUT });
            //  targeting the last/newest condition row by label text
            const optionLabel = conditionPanel.getByText('条件选项').last();
            await optionLabel.click({ timeout: ACTION_TIMEOUT });
            await this.page
                .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
                .getByRole('option', { name: condition.option, exact: true })
                .click({ timeout: ACTION_TIMEOUT });

            const operatorLabel = conditionPanel.getByText('逻辑符').last();
            await operatorLabel.click({ timeout: ACTION_TIMEOUT });
            await this.page
                .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
                .getByRole('option', { name: condition.operator, exact: true })
                .click({ timeout: ACTION_TIMEOUT });

            await this.fillConditionValue(conditionPanel, condition);
        }
    }

    /** 填写单个条件行的匹配值；不同条件选项可能对应 textarea / select / 无需值 等形态。 */
    private async fillConditionValue(
        conditionPanel: Locator,
        condition: import('../../../data/strategy-template-access-control.mock').AccessControlConditionMock
    ) {
        await this.page.waitForTimeout(200);

        // 1. 标准 textarea（最常见）
        const textbox = conditionPanel
            .getByRole('textbox', { name: '请输入，多个以换行分隔' })
            .last();
        if (await textbox.isVisible().catch(() => false)) {
            await textbox.click({ timeout: ACTION_TIMEOUT });
            await textbox.fill(condition.value, { timeout: ACTION_TIMEOUT });
            return;
        }

        // 2. 下拉选择值（标签/账号组/区域/业务类型/请求方法等）：
        //    条件行的第三个 ant-select 为值选择器，支持输入查询，选完后由弹窗确定按钮统一提交。
        const valueSelect = conditionPanel.locator('.ant-select').nth(2);
        if ((await valueSelect.count()) > 0 && (await valueSelect.isVisible().catch(() => false))) {
            try {
                await valueSelect.click({ timeout: ACTION_TIMEOUT });
                const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
                await dropdown.waitFor({ state: 'visible', timeout: ASSERT_TIMEOUT });

                // 等选项加载完成（最多轮询 3s）
                let options = dropdown.getByRole('option');
                await expect
                    .poll(
                        async () => options.count(),
                        { timeout: 3_000, intervals: [200, 400] }
                    )
                    .toBeGreaterThan(0);

                // 解析 {{DYNAMIC:默认值}} 占位符；静态值则直接使用
                const dynamicMatch = condition.value.match(/^\{\{DYNAMIC(?::(.*))?\}\}$/);
                const preferredValue = dynamicMatch ? (dynamicMatch[1] ?? '') : condition.value;

                // 先尝试在搜索框输入目标值进行过滤
                const searchInput = dropdown.locator('.ant-select-search__field').first();
                if (preferredValue && (await searchInput.count()) > 0 && (await searchInput.isVisible().catch(() => false))) {
                    await searchInput.fill(preferredValue, { timeout: ACTION_TIMEOUT });
                    await this.page.waitForTimeout(300);
                    options = dropdown.getByRole('option');
                }

                // 优先按目标值精确匹配；匹配不到再选第一个可用项
                let target = options.filter({ hasText: preferredValue }).first();
                if (!(await target.isVisible().catch(() => false))) {
                    target = options.first();
                }
                const optionText = await target.innerText().catch(() => '');
                await target.click({ timeout: ACTION_TIMEOUT });

                // 把实际选中的值写回，方便调用方断言；不强制关闭下拉卡片，
                // 后续 createRule 点击弹窗确定按钮时会自动收起并提交。
                condition.value = optionText.trim();
                return;
            } catch {
                throw new Error(
                    `条件「${condition.option} ${condition.operator}」的值输入类型未支持，请补充 fillConditionValue 处理逻辑`
                );
            }
        }

        // 3. 「为空」类逻辑符通常不需要填值
        if (condition.operator.includes('为空')) {
            return;
        }

        throw new Error(
            `条件「${condition.option} ${condition.operator}」的值输入类型未支持，请补充 fillConditionValue 处理逻辑`
        );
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

    /** 在指定表单分组内，按 radio value 选中（用于防护措施 value=1/5、生效时间 value=1/2） */
    private async fillRadioByValue(modal: Locator, labelPattern: RegExp, value: string) {
        const container = this.fieldContainer(modal, labelPattern);
        const radio = container.locator(`input[type="radio"][value="${value}"]`).first();
        if (await radio.isVisible().catch(() => false)) {
            await radio.click({ timeout: ACTION_TIMEOUT });
            return;
        }
        // 兜底：按 label 文本点（value 不可见时）
        const label = container.locator('label').filter({ hasText: new RegExp(value) }).first();
        if (await label.isVisible().catch(() => false)) {
            await label.click({ timeout: ACTION_TIMEOUT });
        }
    }

    // ---- 定位 ----

    /** 访问控制容器：外层激活 tab pane 内的 .t-common-box（InterfaceProtect 根） */
    private root(): Locator {
        return this.page.locator('.ant-tabs-tabpane-active .t-common-box').last();
    }

    /** 当前激活子 tab 的内容区（TableList 所在 pane） */
    private activePane(): Locator {
        return this.root().locator('.ant-tabs-tabpane-active').first();
    }

    private ruleRow(name: string): Locator {
        return this.activePane()
            .locator('tr.ant-table-row')
            .filter({ hasText: name })
            .first();
    }

    /** 行内操作链接（编辑/删除）。操作列非 fixed，但仍按 data-row-key 跨行定位 + 标签匹配（前端 `<a onClick>` 无 href） */
    private async ruleAction(name: string, action: RegExp): Promise<Locator> {
        const pane = this.activePane();
        const mainRow = this.ruleRow(name);
        const key = await mainRow.getAttribute('data-row-key').catch(() => null);
        const scope = key ? pane.locator(`tr[data-row-key="${key}"]`) : mainRow;
        return scope.locator('a, button').filter({ hasText: action }).first();
    }

    private async clickRowEl(loc: Locator) {
        try {
            await loc.evaluate((el) => (el as HTMLElement).click());
        } catch {
            await loc.click({ timeout: ACTION_TIMEOUT, force: true });
        }
    }

    /** 新增/编辑弹窗根（className="control-add-form"） */
    private modalRoot(): Locator {
        return this.page
            .locator('.control-add-form .ant-modal-content, .ant-modal-content')
            .filter({ hasText: /添加.*规则|编辑.*规则|规则名称|防护/ })
            .last();
    }
}
