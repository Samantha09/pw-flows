import { expect, type Page } from '@playwright/test';
import { LoginPage } from '../../_shared/pages/login.page';
import {
    CONTENT_VALUE_TAB,
    STRATEGY_TEMPLATE_ROUTE,
    StrategyTemplateRiskPolicyPage,
    type StrategyTemplateRiskAction,
} from './strategy-template-risk-policy.page';
import { StrategyTemplatePage } from './protection-setting-strategy-template.page';

const ACTION_TIMEOUT = 10_000;
const TABLE_LOAD_TIMEOUT = 60_000;

export { CONTENT_VALUE_TAB, STRATEGY_TEMPLATE_ROUTE };
export type ContentValueAction = StrategyTemplateRiskAction;

/** 防护设置 - 策略模板详情 - 内容价值观 */
export class ContentValueDetectionPage extends StrategyTemplateRiskPolicyPage {
    static readonly strategyTemplateUrl = `/apiAudit/index.html#/${STRATEGY_TEMPLATE_ROUTE}`;

    constructor(page: Page) {
        super(page, CONTENT_VALUE_TAB);
    }

    async goto(username: string, password: string) {
        const loginPage = new LoginPage(this.page);
        await loginPage.loginIfNeeded(username, password);
        await this.waitForSessionReady();
        await this.openDefaultTemplateDetail();
        await this.switchToContentValueTab();
        await this.expectLoaded();
    }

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
                { timeout: TABLE_LOAD_TIMEOUT }
            )
            .toBe(true);
    }

    async switchToContentValueTab() {
        await this.switchToTab(CONTENT_VALUE_TAB);
    }

    private isOnStrategyTemplateRoute(): boolean {
        return new URL(this.page.url()).hash.includes(STRATEGY_TEMPLATE_ROUTE);
    }

    private isOnTemplateDetail(): boolean {
        const hash = new URL(this.page.url()).hash;
        return hash.includes(STRATEGY_TEMPLATE_ROUTE) && hash.includes('templateId=');
    }

    async openDefaultTemplateDetail() {
        if (this.isOnTemplateDetail() && (await this.detailTitle.isVisible().catch(() => false))) {
            return;
        }

        const templatePage = new StrategyTemplatePage(this.page);
        await templatePage.gotoList({ resetSearch: true });

        const defaultTemplateRow = this.page
            .locator('.page-risk-strategy .ant-table-tbody tr')
            .filter({ hasText: '默认模板' })
            .first();
        await expect(defaultTemplateRow).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
        await defaultTemplateRow
            .locator('a')
            .filter({ hasText: '策略设置' })
            .first()
            .click({ timeout: ACTION_TIMEOUT });
        await expect(this.detailTitle).toBeVisible({ timeout: TABLE_LOAD_TIMEOUT });
    }
}
