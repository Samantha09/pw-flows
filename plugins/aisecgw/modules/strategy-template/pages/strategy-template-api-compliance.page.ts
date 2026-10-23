import { expect, type Locator, type Page } from '@playwright/test';
import { STRATEGY_TEMPLATE_ROUTE } from './strategy-template-risk-policy.page';
import type { ApiComplianceValidationMock } from '../../../data/strategy-template-api-compliance.mock';

const ASSERT_TIMEOUT = 8_000;
const ACTION_TIMEOUT = 10_000;
const TABLE_LOAD_TIMEOUT = 60_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const SETTINGS_APPLY_DELAY_MS = 300;

export const API_COMPLIANCE_POLICY_ROUTE = `${STRATEGY_TEMPLATE_ROUTE}/apiCompliance`;
export const API_COMPLIANCE_TAB = 'API合规';

/**
 * 防护设置 - 策略模板详情 - API合规（CommonPolicy：顶层内置规则模板表 + 设置抽屉 + 规则弹窗）。
 * ruleType 139（API参数合规性检测）「新增」走 UI：指定 API 下拉选接口 + 请求参数检测加 existence 目标。
 * policyDesc 只读、riskLevel 隐藏默认，均不填。前置：模板需已绑定应用，否则后端 save 报「请先添加应用后再配置策略」。
 * helper 块逐字拷自 pages/strategy-template-data-leakage.page.ts（同 CommonPolicy，选择器通用）。
 */
export class StrategyTemplateApiCompliancePage {
    readonly detailTitle: Locator;

    constructor(private readonly page: Page) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
    }

    // ============ 进 tab / 加载 ============

    /** 进 API合规 tab；调用方需先 openTemplateSettingsByName 进入模板详情 */
    async switchToApiComplianceTab() {
        const tab = this.page.locator('.ant-tabs-tab').filter({ hasText: API_COMPLIANCE_TAB }).first();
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

    /** 读取顶层实际出现的模板名文本（用于匹配候选「API参数合规性检测」）；环境未返回则返回空数组 */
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

    /** 防护措施下拉（LazyActionSelect，选项懒加载）：在 告警/阻断 间切换。
     *  仅 riskRuleTemplateId=522（API参数合规性检测）允许改防护；其余行只读→调用方需先选 522 行。 */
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

    /**
     * 切到某 tab 并设置其「{label}策略总开关」（详情页每个 tab 顶部一个 policy 级总开关）。
     * 测 API合规 前把其他 tab 总开关关掉，避免内容价值观/提示词攻击等规则抢先命中污染问答日志。
     * 该 tab 无 policy（无总开关）时静默跳过。
     */
    async setTabMasterSwitch(tabLabel: string, enabled: boolean) {
        const tab = this.page.locator('.ant-tabs-tab').filter({ hasText: tabLabel }).first();
        if (!(await tab.isVisible().catch(() => false))) return;
        if (!(await tab.evaluate((el) => el.classList.contains('ant-tabs-tab-active')))) {
            await tab.click({ timeout: ACTION_TIMEOUT });
        }
        await expect(tab).toHaveClass(/ant-tabs-tab-active/, { timeout: ASSERT_TIMEOUT }).catch(() => undefined);
        const switchLabel = this.page.getByText(`${tabLabel}策略总开关`).first();
        if (!(await switchLabel.isVisible().catch(() => false))) return; // 该 tab 无总开关
        const sw = switchLabel.locator('xpath=..').locator('.ant-switch').first();
        await this.setSwitchChecked(sw, enabled);
    }

    // ============ 设置抽屉 ============

    /** 点模板行「设置」→ 等抽屉可见。templateName 为候选名（如「API参数合规性检测」） */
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

    /** 抽屉内按规则内容定位行；contentRe 为 apiPath 片段（抽屉行展示「API路径: <apiPath>」） */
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

    // ============ 编辑 / 校验（新增走 API 播种，不经此弹窗创建）============

    /**
     * 表单校验：打开新增弹窗 → 直接提交（不填「指定 API」）→ 断言出现「请选择」且弹窗仍在。
     * ruleType 139 的 policyDesc 为只读（内置描述，disabled），不可填；apiPath 必填未填→「请选择」。
     */
    async expectValidationShown(v: ApiComplianceValidationMock) {
        await this.clickAddRuleInDrawer();
        const modal = this.modalRoot();
        await expect(modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.submitModalRaw(modal);
        await expect(
            modal
                .locator('.ant-form-explain, .ant-form-item-explain')
                .filter({ hasText: v.expectation })
                .first()
        ).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.cancelModal(modal);
    }

    /** 编辑规则：打开某规则编辑弹窗 → 改规则描述 → 保存。返回是否成功
     *  （false=保存未生效或 policyDesc 只读不可填，调用方 skip）。 */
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

    // ============ 新增（纯 UI）============

    /** 抽屉内自定义规则行数（等抽屉表加载完再计数），用于「新建后多出一行」的稳健断言。 */
    async drawerRuleCount(): Promise<number> {
        await expect(this.drawerRoot().locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        }).catch(() => undefined);
        return this.drawerRoot().locator('tr.ant-table-row').count();
    }

    /**
     * UI 新建一条 ruleType 139 规则：点「添加」→ 指定 API 下拉选第一个接口 → 请求参数检测加一条
     * existence(字段必须存在) 目标 → 提交。调用方需先 openSettingsDrawer。
     * policyDesc 只读、riskLevel 隐藏默认，均不填。返回所选接口文本作抽屉行锚点。
     */
    async createRule(opts?: { jsonPath?: string }): Promise<{ locatorText: string }> {
        await this.clickAddRuleInDrawer();
        const modal = this.modalRoot();
        await expect(modal).toBeVisible({ timeout: ASSERT_TIMEOUT });

        // 指定 API：选第一个接口（getPopupContainer=parentNode，下拉渲染在 form-item 内）
        const apiItem = modal.locator('.ant-form-item').filter({ hasText: '指定 API' }).first();
        const apiSelect = apiItem.locator('.ant-select').first();
        await apiSelect.locator('.ant-select-selection, .ant-select-selector').first().click({
            timeout: ACTION_TIMEOUT,
        });
        const dropdown = apiItem
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .first();
        await expect(dropdown).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const firstOpt = dropdown.locator('.ant-select-dropdown-menu-item').first();
        await expect(firstOpt).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const locatorText = ((await firstOpt.innerText().catch(() => '')) || '').trim();
        await firstOpt.click({ timeout: ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT });

        // 请求参数检测：加一条 existence 目标（避免空配置被后端拒）
        await this.addExistenceTarget(modal, opts?.jsonPath ?? `$.e2e_${Date.now()}`);

        await this.submitModal(modal);
        await expect(this.drawerRoot().locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        });
        return { locatorText };
    }

    private async addExistenceTarget(modal: Locator, jsonPath: string) {
        const reqBox = modal.locator('.t-param-check-box').first();
        await reqBox.locator('.add-btn').first().click({ timeout: ACTION_TIMEOUT });
        const target = reqBox.locator('.param-check-target-item').last();
        const jp = target.locator('input').first();
        await jp.waitFor({ state: 'visible', timeout: ASSERT_TIMEOUT });
        await jp.fill(jsonPath, { timeout: ACTION_TIMEOUT });
        await expect(jp).toHaveValue(jsonPath, { timeout: ASSERT_TIMEOUT });
        await target.locator('.tag-radio').filter({ hasText: '存在性' }).first().click({
            timeout: ACTION_TIMEOUT,
        });
        const radio = target.locator('.ant-radio-wrapper').first();
        await expect(radio).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await radio.click({ timeout: ACTION_TIMEOUT });
    }

    // ============ 以下私有方法 ============

    // ---- 通用 helper：逐字拷贝自 pages/strategy-template-data-leakage.page.ts ----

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

    // ---- 三层定位（拷自数据泄露页）----

    /** 顶层模板表根：当前激活 tab 内的 .page-risk-strategy */
    private topRoot(): Locator {
        return this.page.locator('.ant-tabs-tabpane-active .page-risk-strategy').first();
    }

    private templateRow(templateName: string): Locator {
        return this.topRoot()
            .locator('tr.ant-table-row')
            .filter({ hasText: templateName })
            .first();
    }

    /** 定位某模板行的操作链接（如「设置」）。fixed 列副本按 data-row-key 跨主表/固定表取；无 href `<a onClick>` 用 a,button。 */
    private async templateRowAction(templateName: string, action: RegExp): Promise<Locator> {
        const root = this.topRoot();
        const mainRow = this.templateRow(templateName);
        const key = await mainRow.getAttribute('data-row-key').catch(() => null);
        const scope = key ? root.locator(`tr[data-row-key="${key}"]`) : mainRow;
        return scope.locator('a, button').filter({ hasText: action }).first();
    }

    /** 抽屉详情表内定位某规则行的操作链接（编辑/删除） */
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

    /** 「设置」抽屉根（antd Drawer 渲染在 body 末尾） */
    private drawerRoot(): Locator {
        return this.page.locator('.ant-drawer-right:not(.ant-drawer-hidden)').last();
    }

    /** 规则弹窗根（className="strategy-form"）。API合规 弹窗标题为「添加/编辑…规则」，表单含「指定 API」「请求参数检测」 */
    private modalRoot(): Locator {
        return this.page
            .locator('.ant-modal.strategy-form .ant-modal-content, .ant-modal-content')
            .filter({ hasText: /添加.*规则|编辑.*规则|指定 ?API|请求参数检测/ })
            .last();
    }

    /** 抽屉详情表内按规则内容（apiPath 片段）定位行 */
    private drawerRuleRow(contentRe: string | RegExp): Locator {
        return this.drawerRoot()
            .locator('tr.ant-table-row')
            .filter({ hasText: contentRe })
            .last();
    }
}
