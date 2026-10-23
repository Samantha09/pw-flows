import type { Page } from '@playwright/test';
import {
    CONTENT_VALUE_TAB,
    PROMPT_ATTACK_TAB,
    StrategyTemplateRiskPolicyPage,
    type StrategyTemplateRiskAction,
} from './strategy-template-risk-policy.page';

export { CONTENT_VALUE_TAB, PROMPT_ATTACK_TAB };
export type PromptAttackAction = StrategyTemplateRiskAction;

/** 防护设置 - 策略模板详情 - 提示词攻击 */
export class PromptAttackStrategyPage extends StrategyTemplateRiskPolicyPage {
    constructor(page: Page) {
        super(page, PROMPT_ATTACK_TAB);
    }

    async switchToPromptAttackTab() {
        await this.switchToTab(PROMPT_ATTACK_TAB);
    }

    async switchToContentValueTab() {
        await this.switchToTab(CONTENT_VALUE_TAB);
    }
}
