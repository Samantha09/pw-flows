import { expect, type Locator, type Page } from '@playwright/test';
import { qaTestMocks } from '../../../data/qa-test.mock';
import { LoginPage } from './login.page';

const E2E_ASSERT_TIMEOUT = 8_000;
const E2E_ACTION_TIMEOUT = 10_000;
const E2E_DROPDOWN_CLOSE_TIMEOUT = 3_000;
const E2E_STREAM_TEST_TIMEOUT = 120_000;

/** 业务设置 - 问答测试（src/pages/businessSetting/QATest） */
export const QA_TEST_ROUTE = 'businessSetting/qaaTest';

export class QATestPage {
    static readonly listUrl = `/apiAudit/index.html#/${QA_TEST_ROUTE}`;

    readonly pageRoot: Locator;
    readonly titleBar: Locator;
    readonly description: Locator;
    readonly inputColumn: Locator;
    readonly resultColumn: Locator;
    readonly queryTextarea: Locator;
    readonly appSelect: Locator;
    readonly apiUrlInput: Locator;
    readonly apiKeyInput: Locator;
    readonly accountInput: Locator;
    readonly startTestButton: Locator;
    readonly clearButton: Locator;

    constructor(private readonly page: Page) {
        this.pageRoot = page.locator('.page-QA-test');
        this.titleBar = this.pageRoot.locator('.t-commom-titlebar-box, .t-tx-title-bar');
        this.description = this.pageRoot.locator('> p').first();
        this.inputColumn = this.pageRoot.locator('.Q-col');
        this.resultColumn = this.pageRoot.locator('.A-col');
        this.queryTextarea = this.page.locator('#query');
        this.appSelect = this.page.locator('#appId');
        this.apiUrlInput = this.page.locator('#apiUrl');
        this.apiKeyInput = this.page.locator('#apiKey');
        this.accountInput = this.page.locator('#accountName');
        this.startTestButton = this.pageRoot.getByRole('button', {
            name: qaTestMocks.startTestButton,
        });
        this.clearButton = this.pageRoot.getByRole('button', {
            name: /^\s*清\s*空\s*$/,
        });
    }

    isOnPage(): boolean {
        return new URL(this.page.url()).hash.includes(QA_TEST_ROUTE);
    }

    /** 登录后会写入 token 与菜单，未就绪时页面可能空白 */
    async waitForSessionReady() {
        await expect
            .poll(
                async () =>
                    this.page.evaluate(() => {
                        const token = sessionStorage.getItem('_token');
                        const menusMap = sessionStorage.getItem('_menusMap');
                        if (!token || !menusMap) {
                            return false;
                        }
                        return Object.keys(JSON.parse(menusMap)).length > 0;
                    }),
                { timeout: 60_000 }
            )
            .toBe(true);
    }

    async goto(username: string, password: string) {
        const loginPage = new LoginPage(this.page);
        await loginPage.loginIfNeeded(username, password);
        await this.waitForSessionReady();

        if (!this.isOnPage()) {
            await this.page.goto(QATestPage.listUrl);
        }

        await this.expectLoaded();
    }

    async expectLoaded(options?: { timeout?: number }) {
        const timeout = options?.timeout ?? E2E_ASSERT_TIMEOUT;
        await expect(this.page).toHaveURL(/qaaTest/, { timeout });
        await expect(this.pageRoot).toBeVisible({ timeout });
        await expect(this.titleBar).toBeVisible({ timeout });
        await expect(this.inputColumn).toBeVisible({ timeout });
        await expect(this.resultColumn).toBeVisible({ timeout });
    }

    async expectPageDescription() {
        await expect(this.description).toHaveText(qaTestMocks.pageDescription, {
            timeout: E2E_ASSERT_TIMEOUT,
        });
    }

    async expectEmptyResultState() {
        await expect(
            this.resultColumn.getByText(qaTestMocks.emptyStateTitle, { exact: true })
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }

    async expectInputSectionLabels() {
        await expect(
            this.inputColumn.getByText(qaTestMocks.inputSectionTitle, { exact: true })
        ).toBeVisible();
        await expect(
            this.inputColumn.getByText(qaTestMocks.inputConfigTitle, { exact: true })
        ).toBeVisible();
        await expect(
            this.inputColumn.getByText(qaTestMocks.outputConfigTitle, { exact: true })
        ).toBeVisible();
        await expect(
            this.inputColumn.getByText(qaTestMocks.labels.query, { exact: true })
        ).toBeVisible();
        await expect(
            this.inputColumn.getByText(qaTestMocks.labels.app, { exact: true })
        ).toBeVisible();
    }

    async expectResultSectionTitle() {
        await expect(
            this.resultColumn.getByText(qaTestMocks.resultSectionTitle, { exact: true })
        ).toBeVisible();
    }

    async fillQuery(text: string) {
        await this.queryTextarea.fill(text, { timeout: E2E_ACTION_TIMEOUT });
    }

    private async openAppSelectDropdown() {
        await this.appSelect.locator('.ant-select-selection').click({
            timeout: E2E_ACTION_TIMEOUT,
        });
        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .last();
        await expect(dropdown).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        return dropdown;
    }

    /** 等待大模型应用下拉选项加载（getApps 异步） */
    async waitForAppOptionsLoaded() {
        const dropdown = await this.openAppSelectDropdown();
        await expect(dropdown.locator('.ant-select-dropdown-menu-item').first()).toBeVisible({
            timeout: 60_000,
        });
        await this.page.keyboard.press('Escape');
        await expect(dropdown).toBeHidden({ timeout: E2E_DROPDOWN_CLOSE_TIMEOUT });
    }

    /** 下拉中是否存在指定应用名（打开后自动关闭下拉） */
    async hasAppOption(appName: string): Promise<boolean> {
        const dropdown = await this.openAppSelectDropdown();
        const visible = await dropdown
            .locator('.ant-select-dropdown-menu-item')
            .getByText(appName, { exact: true })
            .isVisible()
            .catch(() => false);
        await this.page.keyboard.press('Escape');
        await expect(dropdown).toBeHidden({ timeout: E2E_DROPDOWN_CLOSE_TIMEOUT });
        return visible;
    }

    async selectApp(appName: string) {
        const dropdown = await this.openAppSelectDropdown();
        const option = dropdown
            .locator('.ant-select-dropdown-menu-item')
            .getByText(appName, { exact: true });
        await expect(option).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await option.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: E2E_DROPDOWN_CLOSE_TIMEOUT });
        await expect(this.appSelect.locator('.ant-select-selection-selected-value')).toContainText(
            appName,
            { timeout: E2E_ASSERT_TIMEOUT }
        );
    }

    async expectAppOutputFieldsVisible() {
        await expect(
            this.inputColumn.getByText(qaTestMocks.labels.api, { exact: true })
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await expect(this.apiUrlInput).toBeVisible();
        await expect(this.apiKeyInput).toBeVisible();
        await expect(
            this.inputColumn.getByText(qaTestMocks.labels.account, { exact: true })
        ).toBeVisible();
        await expect(this.accountInput).toBeVisible();
    }

    async expectApiUrlFilled() {
        await expect(this.apiUrlInput).not.toHaveValue('', { timeout: E2E_ASSERT_TIMEOUT });
    }

    async fillApiKey(apiKey: string) {
        await this.apiKeyInput.fill(apiKey, { timeout: E2E_ACTION_TIMEOUT });
    }

    async fillAccount(accountName: string) {
        await this.accountInput.fill(accountName, { timeout: E2E_ACTION_TIMEOUT });
    }

    async clickStartTest() {
        await this.startTestButton.click({ timeout: E2E_ACTION_TIMEOUT });
    }

    async clickClear() {
        await this.clearButton.click({ timeout: E2E_ACTION_TIMEOUT });
    }

    async expectQueryValidationError() {
        await expect(
            this.inputColumn.getByText(qaTestMocks.validationMessages.queryRequired)
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }

    async expectApiKeyValidationError() {
        await expect(
            this.inputColumn.getByText(qaTestMocks.validationMessages.apiKeyRequired)
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }

    /** 点击开始测试后进入 loading（initFlag=false 后不再展示空状态） */
    async expectTestingStarted() {
        await expect(
            this.resultColumn.getByText(qaTestMocks.emptyStateTitle, { exact: true })
        ).toHaveCount(0, { timeout: E2E_ASSERT_TIMEOUT });
    }

    /**
     * 等待流式问答结束：右侧 Spin 消失，且未回到初始空状态。
     * 失败时页面会 toast「问答测试失败」，由调用方按需断言。
     */
    async waitForTestComplete() {
        await expect(this.resultColumn.locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: E2E_STREAM_TEST_TIMEOUT,
        });
        await expect(
            this.resultColumn.getByText(qaTestMocks.emptyStateTitle, { exact: true })
        ).toHaveCount(0);
    }

    /** 测试结果区至少展示「原始结果」「最终结果」或风险信息之一 */
    async expectResultAreaHasContent() {
        const original = this.resultColumn.getByText(qaTestMocks.resultLabels.original);
        const finalResult = this.resultColumn.getByText(qaTestMocks.resultLabels.final);
        const riskName = this.resultColumn.getByText(qaTestMocks.resultLabels.riskName);
        await expect(original.or(finalResult).or(riskName).first()).toBeVisible({
            timeout: E2E_ASSERT_TIMEOUT,
        });
    }

    async expectRiskName(riskName: string) {
        const riskCol = this.resultColumn
            .locator('.ellipsis')
            .filter({ hasText: qaTestMocks.resultLabels.riskName })
            .first();
        await expect(riskCol).toContainText(riskName, { timeout: E2E_ASSERT_TIMEOUT });
    }

    async expectRiskLevelVisible() {
        await expect(
            this.resultColumn.getByText(qaTestMocks.resultLabels.riskLevel, { exact: true })
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }

    async expectActionTypeVisible() {
        await expect(
            this.resultColumn.getByText(qaTestMocks.resultLabels.actionType, { exact: true })
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
    }

    async expectFinalOutputVisible() {
        await expect(
            this.resultColumn.getByText(qaTestMocks.resultLabels.final, { exact: true })
        ).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await expect(this.resultColumn.locator('.output-box').last()).not.toBeEmpty({
            timeout: E2E_ASSERT_TIMEOUT,
        });
    }
}
