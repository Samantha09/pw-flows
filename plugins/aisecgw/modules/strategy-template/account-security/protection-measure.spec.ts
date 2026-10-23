/**
 * 录制整理版示例：策略模板 / 账号安全 —— 防护措施切换。
 * 原始录制：raw/ 待补（首次 codegen 后归档）；本版流程已在 53.199 实测通过（2026-07-13）。
 *
 * 整理要点（对照 raw 草稿时看这四点）：
 *  1. 登录收敛为 LoginPage.loginIfNeeded，不录登录步骤；
 *  2. 下拉选项动态读取（实测各规则不同：放行/拒答、告警/阻断），不写死；
 *  3. 切换走异步保存，回填值用 expect.poll 轮询，不用固定 sleep；
 *  4. 临时模板/应用 afterAll 清理（KEEP 模式 CONTENT_VALUE_E2E_CLEANUP=never 保留）。
 */
import { expect } from '@playwright/test';
import { test } from '../../../../fixtures';
import { createKnowledgeBaseLLMAppMock } from '../../../data/llm-application.mock';
import {
    ACCOUNT_SECURITY_TAB,
    createAccountSecurityRunId,
    createAccountSecurityTempNames,
} from '../../../data/strategy-template-account-security.mock';
import { LoginPage } from '../../_shared/pages/login.page';
import { StrategyTemplateCommonPolicyPage } from '../pages/strategy-template-common-policy.page';
import { StrategyTemplatePage } from '../pages/protection-setting-strategy-template.page';
import {
    STRATEGY_TEMPLATE_E2E_CLEANUP,
    StrategyTemplateE2EHelper,
    type StrategyTemplateRiskSample,
} from '../../../utils/strategy-template-e2e';

const username = process.env.LOGIN_USERNAME || '';
const password = process.env.LOGIN_PASSWORD || '';

const runId = createAccountSecurityRunId();
const tempNames = createAccountSecurityTempNames(runId);
const tempAppForm = createKnowledgeBaseLLMAppMock(runId, tempNames.appName);
const e2e = new StrategyTemplateE2EHelper<StrategyTemplateRiskSample>({
    tempNames,
    difySimulationLinkText: '访问仿真 Dify 应用',
    quickTab: '提示词攻击快捷样例',
    qaLogTab: '问答日志',
    qaColumns: {
        requestTime: '请求时间',
        prompt: '用户提示词',
        app: '大模型应用',
        risk: '风险',
        riskLevel: '风险等级',
        action: '防护措施',
    },
    noRiskLevel: '无风险',
    allowAction: '放行',
    policyRiskNames: [ACCOUNT_SECURITY_TAB],
    policyLabel: ACCOUNT_SECURITY_TAB,
});

test.describe('账号安全（录制整理版）', () => {
    test.describe.configure({ mode: 'serial', timeout: 300_000 });

    test.beforeAll(async ({ page }) => {
        await new LoginPage(page).loginIfNeeded(username, password);
        const templatePage = new StrategyTemplatePage(page);
        await templatePage.goto(username, password);
        await templatePage.createTemplateIfMissing(tempNames.templateName, tempNames.templateDesc);
        await e2e.createTemporaryApp(page, tempAppForm);
    });

    test.afterAll(async ({ page }, testInfo) => {
        await e2e.cleanupTemporaryAssets(
            page,
            testInfo,
            username,
            password,
            STRATEGY_TEMPLATE_E2E_CLEANUP,
            false
        );
    });

    test('防护措施在可编辑行上切换并回填', async ({ page }) => {
        // step 1: 打开模板设置 → 账号安全 tab
        const templatePage = new StrategyTemplatePage(page);
        await templatePage.openTemplateSettingsByName(tempNames.templateName);
        const cp = new StrategyTemplateCommonPolicyPage(page, ACCOUNT_SECURITY_TAB);
        await cp.switchToTab();
        await cp.expectLoaded();

        // step 2: 定位首条可编辑防护措施行（codegen 录的是点击，这里换成结构扫描）
        const row = await cp.firstEditableProtectionMeasureRow();
        test.skip(!row, '账号安全无可编辑防护措施行');
        const before = await cp.readProtectionMeasureOnRow(row!);

        // step 3: 动态读选项，切到非当前值
        const options = await cp.listProtectionMeasureOptionsOnRow(row!);
        const target = options.find((o) => o !== before);
        test.skip(!target, `防护措施仅一个选项（${JSON.stringify(options)}），无法切换`);

        // step 4: 切换 + 轮询回填断言 + 还原
        await cp.setProtectionMeasureOnRow(row!, target!);
        await expect
            .poll(() => cp.readProtectionMeasureOnRow(row!), { timeout: 10_000 })
            .toContain(target!);
        await cp.setProtectionMeasureOnRow(row!, before);
        await expect
            .poll(() => cp.readProtectionMeasureOnRow(row!), { timeout: 10_000 })
            .toContain(before);
    });
});
