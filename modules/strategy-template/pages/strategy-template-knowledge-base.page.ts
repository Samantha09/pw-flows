import { expect, type Locator, type Page } from '@playwright/test';
import { STRATEGY_TEMPLATE_ROUTE } from './strategy-template-risk-policy.page';
import type {
    KnowledgeBaseAnswerRuleMock,
    KnowledgeBaseRefusalRuleMock,
} from '../../../data/strategy-template-knowledge-base.mock';

const ASSERT_TIMEOUT = 8_000;
const ACTION_TIMEOUT = 10_000;
const TABLE_LOAD_TIMEOUT = 60_000;
const DROPDOWN_CLOSE_TIMEOUT = 3_000;
const SETTINGS_APPLY_DELAY_MS = 300;

export const KNOWLEDGE_BASE_POLICY_ROUTE = `${STRATEGY_TEMPLATE_ROUTE}/securityAnswerPolicy`;
export const KNOWLEDGE_BASE_TAB = '知识库';

type RuleKind = 'answer' | 'refusal';

/** 防护设置 - 策略模板详情 - 知识库（代答 / 拒答规则） */
export class StrategyTemplateKnowledgeBasePage {
    static readonly strategyTemplateUrl = `/apiAudit/index.html#/${KNOWLEDGE_BASE_POLICY_ROUTE}`;

    readonly detailTitle: Locator;

    constructor(private readonly page: Page) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
    }

    async openFromCurrentTemplateDetail() {
        if (!this.isOnKnowledgeBasePolicyRoute()) {
            await this.switchToKnowledgeBasePolicy();
        }
        await this.expectLoaded({ timeout: TABLE_LOAD_TIMEOUT });
    }

    async switchToKnowledgeBasePolicy() {
        const tabLabels = [KNOWLEDGE_BASE_TAB, '安全回复', '安全回复策略'];
        for (const label of tabLabels) {
            const tab = this.page.locator('.ant-tabs-tab').filter({ hasText: label }).first();
            if (await tab.isVisible().catch(() => false)) {
                if (!(await tab.evaluate((el) => el.classList.contains('ant-tabs-tab-active')))) {
                    await tab.click({ timeout: ACTION_TIMEOUT });
                }
                await expect(tab).toHaveClass(/ant-tabs-tab-active/, {
                    timeout: ASSERT_TIMEOUT,
                });
                return;
            }
        }

        await this.page.goto(StrategyTemplateKnowledgeBasePage.strategyTemplateUrl);
    }

    async expectLoaded(options?: { timeout?: number }) {
        const timeout = options?.timeout ?? ASSERT_TIMEOUT;
        await expect(this.page).toHaveURL(/strategyTemplate|securityAnswerPolicy/, {
            timeout,
        });
        await expect(
            this.page
                .locator('body')
                .getByText(/知识库|安全回复|拒答规则|回答规则|代答规则/)
                .first()
        ).toBeVisible({ timeout });
    }

    async waitForLoaded() {
        await expect(this.searchRoot().locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: TABLE_LOAD_TIMEOUT,
        });
    }

    async expectPolicyAreasVisible() {
        await this.waitForLoaded();
        await expect(this.ruleKnowledgeTab('代答知识库')).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await expect(this.ruleKnowledgeTab('拒答知识库')).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await expect(
            this.searchRoot().getByText(/策略|规则|知识库|安全回复/).first()
        ).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async expectRuleControlsVisible() {
        await this.waitForLoaded();
        await expect(this.totalSwitch().or(this.searchRoot().locator('.ant-switch').first())).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await this.switchToAnswerKnowledgeBase();
        await expect(this.addRuleButton('answer')).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.switchToRefusalKnowledgeBase();
        await expect(this.addRuleButton('refusal')).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    async setTotalSwitch(enabled: boolean) {
        await this.waitForLoaded();
        const switchControl = this.totalSwitch();
        if (!(await switchControl.isVisible().catch(() => false))) {
            return;
        }
        await this.setSwitchChecked(switchControl, enabled);
    }

    async createAnswerRule(rule: KnowledgeBaseAnswerRuleMock, options?: { enabled?: boolean }) {
        await this.switchToAnswerKnowledgeBase();
        await this.deleteRuleIfVisible(rule.name);
        await this.openRuleModal('answer');
        const modal = await this.visibleModal(/回答|代答|新增|添加|编辑/);

        await this.fillTextField(modal, [/规则名称|名称/], rule.name);
        if (
            !(await this.trySelectByFieldId(modal, 'matchType', rule.matchLabel)) &&
            !(await this.trySelectOption(
                modal,
                [/触发条件|匹配方式|匹配类型|命中方式|类型/],
                rule.matchLabel
            ))
        ) {
            throw new Error(`未找到代答规则触发条件类型选择框：${rule.matchLabel}`);
        }
        await this.fillFieldByIdOrLabels(
            modal,
            ['matchPattern'],
            rule.matchType === 'regex'
                ? [/触发条件|正则|表达式|匹配内容|匹配规则|关键词/]
                : [/触发条件|关键词|命中词|匹配内容|匹配规则|正则/],
            rule.matchValue
        );
        await this.fillFieldByIdOrLabels(
            modal,
            ['replyContent'],
            [/回答内容|代答内容|回复内容|返回内容|指定内容|拒答内容/],
            rule.reply
        );
        await this.trySetModalSwitch(modal, true);
        await this.submitModal(modal);
        await this.expectRuleVisible(rule.name);
        await this.setRuleEnabled(rule.name, options?.enabled ?? true);
    }

    async createRefusalRule(rule: KnowledgeBaseRefusalRuleMock, options?: { enabled?: boolean }) {
        await this.switchToRefusalKnowledgeBase();
        await this.deleteRuleIfVisible(rule.name);
        await this.openRuleModal('refusal');
        const modal = await this.visibleModal(/拒答|新增|添加|编辑/);

        await this.fillFieldByIdOrLabels(
            modal,
            ['templateName', 'ruleName'],
            [/规则名称|名称/],
            rule.name
        );
        if (
            !(await this.trySelectByFieldId(modal, 'riskType', rule.categoryName)) &&
            !(await this.trySelectOption(
                modal,
                [/触发风险|拒答分类|风险分类|分类|命中分类|策略分类/],
                rule.categoryName
            ))
        ) {
            throw new Error(`未找到拒答规则触发风险选择框：${rule.categoryName}`);
        }
        await this.fillFieldByIdOrLabels(
            modal,
            ['templateContent', 'replyContent'],
            [/拒答内容|回复内容|返回内容|指定内容|回答内容|代答内容/],
            rule.reply
        );
        await this.trySetModalSwitch(modal, true);
        await this.submitModal(modal);
        await this.expectRuleVisible(rule.name);
        await this.setRuleEnabled(rule.name, options?.enabled ?? true);
    }

    async setAnswerRuleEnabled(ruleName: string, enabled: boolean) {
        await this.switchToAnswerKnowledgeBase();
        await this.setRuleEnabled(ruleName, enabled);
    }

    async setRefusalRuleEnabled(ruleName: string, enabled: boolean) {
        await this.switchToRefusalKnowledgeBase();
        await this.setRuleEnabled(ruleName, enabled);
    }

    async setAnswerRuleAlertEnabled(ruleName: string, enabled: boolean) {
        await this.switchToAnswerKnowledgeBase();
        await this.setRuleAlertEnabled(ruleName, enabled);
    }

    async expectRuleVisible(ruleName: string) {
        await expect(this.ruleByName(ruleName)).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    }

    async expectAnswerRuleVisible(ruleName: string) {
        await this.switchToAnswerKnowledgeBase();
        await this.expectRuleVisible(ruleName);
    }

    async expectRefusalRuleVisible(ruleName: string) {
        await this.switchToRefusalKnowledgeBase();
        await this.expectRuleVisible(ruleName);
    }

    async moveRuleToTopIfAvailable(ruleName: string) {
        const row = this.ruleByName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const moveButton = row
            .locator('button,a')
            .filter({ hasText: /置顶|上移|优先|移到顶部/ })
            .first();
        if (await moveButton.isVisible().catch(() => false)) {
            await moveButton.click({ timeout: ACTION_TIMEOUT });
            await this.waitForLoaded();
        }
    }

    async deleteRuleIfVisible(ruleName: string) {
        const row = this.ruleByName(ruleName);
        if (!(await row.isVisible().catch(() => false))) {
            return;
        }

        const deleteButton = row
            .locator('button,a')
            .filter({ hasText: /删除|移除/ })
            .first();
        await expect(deleteButton).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await deleteButton.click({ timeout: ACTION_TIMEOUT });

        const confirm = this.page.locator('.ant-modal-confirm').last();
        if (await confirm.isVisible().catch(() => false)) {
            await confirm
                .locator('.ant-modal-confirm-btns')
                .getByRole('button')
                .filter({ hasText: /确定|确 定|删除/ })
                .first()
                .click({ timeout: ACTION_TIMEOUT });
        }

        await expect(row).toHaveCount(0, { timeout: TABLE_LOAD_TIMEOUT });
    }

    private isOnKnowledgeBasePolicyRoute() {
        return new URL(this.page.url()).hash.includes('securityAnswerPolicy');
    }

    private searchRoot(): Locator {
        const knowledgeText = /知识库|安全回复|回答规则|代答规则|拒答规则|触发条件|代答文案/;
        return this.page
            .locator('.ant-tabs-tabpane-active, .page-adg-audit-retrieval-list, .page-risk-strategy')
            .filter({ hasText: knowledgeText })
            .first();
    }

    private answerArea(): Locator {
        return this.areaByText(/回答规则|代答规则|回答内容|代答/);
    }

    private refusalArea(): Locator {
        return this.areaByText(/拒答规则|拒答内容|拒答/);
    }

    private ruleKnowledgeTab(label: '代答知识库' | '拒答知识库'): Locator {
        return this.searchRoot()
            .locator('button,a,.ant-tabs-tab,.ant-tabs-tab-btn,.ant-radio-button-wrapper,span,div')
            .filter({ hasText: new RegExp(`^${label}$`) })
            .first();
    }

    private async switchRuleKnowledgeTab(label: '代答知识库' | '拒答知识库') {
        const tab = this.ruleKnowledgeTab(label);
        await expect(tab).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const className = await tab.getAttribute('class').catch(() => '');
        const ariaSelected = await tab.getAttribute('aria-selected').catch(() => null);
        if (
            ariaSelected !== 'true' &&
            !className?.includes('active') &&
            !className?.includes('checked')
        ) {
            await tab.click({ timeout: ACTION_TIMEOUT });
            await this.waitForLoaded();
        }
    }

    private async switchToAnswerKnowledgeBase() {
        await this.switchRuleKnowledgeTab('代答知识库');
    }

    private async switchToRefusalKnowledgeBase() {
        await this.switchRuleKnowledgeTab('拒答知识库');
    }

    private areaByText(labelPattern: RegExp): Locator {
        return this.searchRoot()
            .locator(
                '.ant-card, .ant-collapse-item, .ant-table-wrapper, .table-box, section, .rule-list, .strategy-list, .ant-row'
            )
            .filter({ hasText: labelPattern })
            .first()
            .or(this.searchRoot().filter({ hasText: labelPattern }))
            .first();
    }

    private totalSwitch(): Locator {
        return this.searchRoot().locator('.ant-switch').first();
    }

    private async openRuleModal(kind: RuleKind) {
        if (await this.clickAddButtonInActiveRuleArea(kind)) {
            return;
        }

        const headingLabels =
            kind === 'answer'
                ? ['代答知识库', '回答规则', '代答规则']
                : ['拒答知识库', '拒答规则'];
        if (await this.clickAddButtonAfterHeading(headingLabels)) {
            return;
        }

        const scope = kind === 'answer' ? this.answerArea() : this.refusalArea();
        const patterns =
            kind === 'answer'
                ? [/新增回答|添加回答|新建回答|新增代答|添加代答|新增规则|添加规则|新增|添加/]
                : [/新增拒答|添加拒答|新建拒答|新增规则|添加规则|新增|添加/];

        for (const pattern of patterns) {
            const button = scope.getByRole('button', { name: pattern }).first();
            if (await button.isVisible().catch(() => false)) {
                await button.click({ timeout: ACTION_TIMEOUT });
                return;
            }

            const textButton = scope.locator('button,a').filter({ hasText: pattern }).first();
            if (await textButton.isVisible().catch(() => false)) {
                await textButton.click({ timeout: ACTION_TIMEOUT });
                return;
            }
        }

        throw new Error(
            `未找到${kind === 'answer' ? '回答/代答' : '拒答'}规则新增按钮，请确认知识库策略页控件文案。`
        );
    }

    private addRuleButton(kind: RuleKind): Locator {
        const buttons = this.searchRoot().getByRole('button', { name: /新增|添加|新建/ });
        return kind === 'refusal' ? buttons.last() : buttons.first();
    }

    private async clickAddButtonInActiveRuleArea(kind: RuleKind) {
        const button = this.addRuleButton(kind);
        if (!(await button.isVisible().catch(() => false))) {
            return false;
        }

        await button.click({ timeout: ACTION_TIMEOUT });
        return true;
    }

    private async clickAddButtonAfterHeading(headingLabels: string[]) {
        for (const label of headingLabels) {
            const heading = this.searchRoot().getByText(label).first();
            if (!(await heading.isVisible().catch(() => false))) {
                continue;
            }

            const button = heading
                .locator(
                    'xpath=following::*[(self::button or self::a) and (contains(normalize-space(.), "新增") or contains(normalize-space(.), "添加") or contains(normalize-space(.), "新建"))][1]'
                )
                .first();
            if (await button.isVisible().catch(() => false)) {
                await button.click({ timeout: ACTION_TIMEOUT });
                return true;
            }
        }

        return false;
    }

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
                            item.querySelector('.ant-form-item-label')?.textContent?.trim() ??
                            '';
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
                        elements.map(
                            (el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? ''
                        )
                    )
                    .catch(() => []);
                dropdownText = JSON.stringify(visibleDropdownTexts);

                const option = optionItems.filter({ hasText: optionText }).first();
                if (await option.isVisible().catch(() => false)) {
                    await option.click({ timeout: ACTION_TIMEOUT });
                    await expect(dropdowns).toHaveCount(0, {
                        timeout: DROPDOWN_CLOSE_TIMEOUT,
                    });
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
        await expect(modal).toBeHidden({ timeout: TABLE_LOAD_TIMEOUT });
        await this.waitForLoaded();
    }

    private ruleByName(ruleName: string): Locator {
        return this.searchRoot()
            .locator(
                'tr.ant-table-row, .ant-list-item, .ant-card, .rule-item, .policy-item, .ant-collapse-item'
            )
            .filter({ hasText: ruleName })
            .first();
    }

    private async setRuleEnabled(ruleName: string, enabled: boolean) {
        await this.setRuleSwitchChecked(ruleName, 0, enabled);
    }

    private async setRuleAlertEnabled(ruleName: string, enabled: boolean) {
        await this.setRuleSwitchChecked(ruleName, 1, enabled);
    }

    private async setRuleSwitchChecked(ruleName: string, switchIndex: number, enabled: boolean) {
        const row = this.ruleByName(ruleName);
        await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
        const switchControl = row.locator('.ant-switch').nth(switchIndex);
        await expect(switchControl).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await this.setSwitchChecked(switchControl, enabled);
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
}
