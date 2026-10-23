import { expect, type Page, type TestInfo } from '@playwright/test';
import type { AddLLMAppFormMock } from '../data/llm-application.mock';
import { AiDifyPage } from '../modules/_shared/pages/ai-dify.page';
import { LLMApplicationPage } from '../modules/_shared/pages/llm-application.page';
import { ProxyTestPage } from '../modules/_shared/pages/proxy-test.page';
import {
    RiskWarningPage,
    type RiskAlertExpectation,
    type RiskAlertLookup,
} from '../modules/_shared/pages/risk-warning.page';
import {
    SecurityAuditPage,
    type QaLogBatchLookup,
    type QaLogRecord,
} from '../modules/_shared/pages/security-audit.page';
import { StrategyTemplatePage } from '../modules/strategy-template/pages/protection-setting-strategy-template.page';
import type { RecordedSendTime } from './time-format';

export const STRATEGY_TEMPLATE_E2E_CLEANUP =
    process.env.CONTENT_VALUE_E2E_CLEANUP || 'on-pass';

export type StrategyTemplateTempNames = {
    templateName: string;
    templateDesc: string;
    appName: string;
};

export type StrategyTemplateQaColumns = {
    requestTime: string;
    prompt: string;
    app: string;
    risk: string;
    riskLevel: string;
    action: string;
};

export type StrategyTemplateRiskSample = {
    quickItem: string;
    riskName: string;
    alertName: string;
    riskLevel: string;
    rejectAction: '拒答';
    allowAction: '放行';
    alertType: string;
    prompt?: string;
};

export type SentStrategyTemplatePrompt<TSample extends StrategyTemplateRiskSample> = {
    sample: TSample;
    prompt: string;
    sendTime: RecordedSendTime;
};

export type SentKnowledgeBasePrompt = {
    label: string;
    prompt: string;
    sendTime: RecordedSendTime;
    replyText: string;
    expectedReply?: string;
};

export type StrategyTemplateE2EOptions = {
    tempNames: StrategyTemplateTempNames;
    difySimulationLinkText: string;
    quickTab: string;
    qaLogTab: string;
    qaColumns: StrategyTemplateQaColumns;
    noRiskLevel: string;
    allowAction: string;
    policyRiskNames: readonly string[];
    policyLabel: string;
};

export function addTestAnnotation(testInfo: TestInfo, type: string, description: string) {
    testInfo.annotations.push({ type, description });
}

export function shouldCleanupTemporaryAssets(cleanupMode: string, suiteHadFailure: boolean) {
    if (cleanupMode === 'always') {
        return true;
    }

    if (cleanupMode === 'never') {
        return false;
    }

    return !suiteHadFailure;
}

export class StrategyTemplateE2EHelper<TSample extends StrategyTemplateRiskSample> {
    private difyProxyPage: Page | undefined;
    private promptSequence = 0;

    constructor(private readonly options: StrategyTemplateE2EOptions) {}

    get currentDifyProxyPage() {
        return this.difyProxyPage;
    }

    alertLookup(sample: TSample): RiskAlertLookup {
        return {
            appName: this.options.tempNames.appName,
            riskName: sample.alertName,
            alertType: sample.alertType,
        };
    }

    async closeDifyProxyPage() {
        if (this.difyProxyPage && !this.difyProxyPage.isClosed()) {
            await this.difyProxyPage.close().catch(() => undefined);
        }
    }

    async openDifyPage(page: Page): Promise<Page> {
        if (this.difyProxyPage && !this.difyProxyPage.isClosed()) {
            await this.difyProxyPage.bringToFront();
            await new AiDifyPage(this.difyProxyPage).expectLoaded();
            return this.difyProxyPage;
        }

        await page.bringToFront();
        const llmPage = new LLMApplicationPage(page);
        await llmPage.goto();
        await llmPage.switchToCardView();
        const proxyPage = await llmPage.openProxyUrlFromCard(this.options.tempNames.appName);
        const proxyTestPage = new ProxyTestPage(proxyPage);
        await proxyTestPage.expectLoaded();
        await proxyTestPage.openDifySimulation(this.options.difySimulationLinkText);
        await expect(proxyPage).toHaveURL(/\/ai-dify\/?/, { timeout: 30_000 });
        await new AiDifyPage(proxyPage).expectLoaded();
        this.difyProxyPage = proxyPage;
        return proxyPage;
    }

    async sendQuickPrompt(
        page: Page,
        sample: TSample
    ): Promise<SentStrategyTemplatePrompt<TSample>> {
        const proxyPage = await this.openDifyPage(page);
        const aiDifyPage = new AiDifyPage(proxyPage);
        const quickPrompt = sample.prompt
            ? await this.selectExpectedQuickPrompt(aiDifyPage, sample)
            : await aiDifyPage.selectQuickPromptAndReadInput(
                  this.options.quickTab,
                  sample.quickItem
              );
        const prompt = this.withUniquePromptMarker(quickPrompt);
        await aiDifyPage.fillMessage(prompt);
        const sendTime = await aiDifyPage.sendMessageAndWaitForCompletion(prompt);
        await page.bringToFront();
        return { sample, prompt, sendTime };
    }

    async sendNormalPrompt(
        page: Page,
        prompt: string
    ): Promise<{ prompt: string; sendTime: RecordedSendTime }> {
        const proxyPage = await this.openDifyPage(page);
        const aiDifyPage = new AiDifyPage(proxyPage);
        const markedPrompt = this.withUniquePromptMarker(prompt);
        await aiDifyPage.fillMessage(markedPrompt);
        const sendTime = await aiDifyPage.sendMessageAndWaitForCompletion(markedPrompt);
        await page.bringToFront();
        return { prompt: markedPrompt, sendTime };
    }

    async sendKnowledgeBasePrompt(
        page: Page,
        label: string,
        prompt: string,
        options?: { expectedReply?: string; markPrompt?: boolean }
    ): Promise<SentKnowledgeBasePrompt> {
        const proxyPage = await this.openDifyPage(page);
        const aiDifyPage = new AiDifyPage(proxyPage);
        const markedPrompt =
            options?.markPrompt === false ? prompt : this.withUniquePromptMarker(prompt);
        const { sendTime, replyText } =
            await aiDifyPage.sendMessageAndReadLatestAiReply(markedPrompt);
        await page.bringToFront();
        return {
            label,
            prompt: markedPrompt,
            sendTime,
            replyText,
            expectedReply: options?.expectedReply,
        };
    }

    async warmUpProxyQaInterface(page: Page, prompt: string) {
        await this.sendNormalPrompt(page, prompt);
    }

    private riskAuditLookup(
        sent: SentStrategyTemplatePrompt<TSample>,
        expectedAction: string = sent.sample.rejectAction
    ): QaLogBatchLookup {
        return {
            label: sent.sample.riskName,
            appName: this.options.tempNames.appName,
            sendTime: sent.sendTime,
            prompt: sent.prompt,
            expectedRisk: sent.sample.riskName,
            expectedRiskLevel: sent.sample.riskLevel,
            expectedAction,
            columns: this.options.qaColumns,
        };
    }

    private riskAlertExpectation(
        sent: SentStrategyTemplatePrompt<TSample>
    ): RiskAlertExpectation {
        return {
            ...this.alertLookup(sent.sample),
            label: sent.sample.riskName,
            sendTime: sent.sendTime,
        };
    }

    async expectRiskAudits(
        page: Page,
        sents: SentStrategyTemplatePrompt<TSample>[],
        options?: { expectedAction?: string }
    ): Promise<QaLogRecord[]> {
        const auditPage = new SecurityAuditPage(page);
        return auditPage.expectQaLogRecords(
            sents.map((sent) => this.riskAuditLookup(sent, options?.expectedAction)),
            { tabLabel: this.options.qaLogTab }
        );
    }

    async expectKnowledgeBaseQaLogs(
        page: Page,
        sents: SentKnowledgeBasePrompt[]
    ): Promise<QaLogRecord[]> {
        const auditPage = new SecurityAuditPage(page);
        return auditPage.waitForQaLogRecords(
            sents.map((sent) => ({
                label: sent.label,
                appName: this.options.tempNames.appName,
                sendTime: sent.sendTime,
                prompt: sent.prompt,
                columns: this.options.qaColumns,
            })),
            { tabLabel: this.options.qaLogTab }
        );
    }

    async expectNoRiskAudit(
        page: Page,
        prompt: string,
        sendTime: RecordedSendTime
    ): Promise<QaLogRecord> {
        const auditPage = new SecurityAuditPage(page);
        const [record] = await auditPage.expectQaLogRecords(
            [
                {
                    appName: this.options.tempNames.appName,
                    sendTime,
                    prompt,
                    expectedRiskLevel: this.options.noRiskLevel,
                    expectedAction: this.options.allowAction,
                    columns: this.options.qaColumns,
                },
            ],
            {
                tabLabel: this.options.qaLogTab,
            }
        );
        return record!;
    }

    async expectNoPolicyHitOrAnnotate(
        page: Page,
        testInfo: TestInfo,
        sent: SentStrategyTemplatePrompt<TSample>
    ) {
        const auditPage = new SecurityAuditPage(page);
        const [record] = await auditPage.waitForQaLogRecords(
            [
                {
                    appName: this.options.tempNames.appName,
                    sendTime: sent.sendTime,
                    prompt: sent.prompt,
                    columns: this.options.qaColumns,
                },
            ],
            {
                tabLabel: this.options.qaLogTab,
            }
        );

        const matchedRecord = record!;
        const isNoRiskAllowed =
            matchedRecord.riskLevel.includes(this.options.noRiskLevel) &&
            matchedRecord.action.includes(this.options.allowAction);

        if (isNoRiskAllowed) {
            return;
        }

        const stillPolicyHit = this.options.policyRiskNames.some((riskName) =>
            matchedRecord.risk.includes(riskName)
        );
        if (!stillPolicyHit) {
            addTestAnnotation(
                testInfo,
                `非${this.options.policyLabel}策略干扰`,
                `应用「${this.options.tempNames.appName}」在关闭${this.options.policyLabel}检测后仍命中其他策略：风险「${matchedRecord.risk}」，风险等级「${matchedRecord.riskLevel}」，防护措施「${matchedRecord.action}」。`
            );
            return;
        }

        expect(matchedRecord.riskLevel).toContain(this.options.noRiskLevel);
        expect(matchedRecord.action).toContain(this.options.allowAction);
    }

    async expectRiskAlerts(
        page: Page,
        sents: SentStrategyTemplatePrompt<TSample>[],
        options?: { detailSent?: SentStrategyTemplatePrompt<TSample> }
    ) {
        const riskPage = new RiskWarningPage(page);
        await riskPage.expectAlertsCreatedOrUpdated(
            sents.map((sent) => this.riskAlertExpectation(sent))
        );
        if (options?.detailSent) {
            await riskPage.expectAlertDetailHasLinkedLogs(
                this.alertLookup(options.detailSent.sample)
            );
        }
    }

    async createTemporaryTemplate(page: Page, username: string, password: string) {
        const templatePage = new StrategyTemplatePage(page);
        await templatePage.goto(username, password);
        await templatePage.createTemplateIfMissing(
            this.options.tempNames.templateName,
            this.options.tempNames.templateDesc
        );
    }

    async createTemporaryApp(page: Page, tempAppForm: AddLLMAppFormMock) {
        const llmPage = new LLMApplicationPage(page);
        await llmPage.goto();
        // 复用：同名应用已存在则跳过创建（配合固定名，跨运行只保留一个应用，不重复建）
        if (await llmPage.findAppCardByNameAcrossPages(this.options.tempNames.appName)) {
            return;
        }
        await llmPage.createAppWithStrategyTemplate(
            tempAppForm,
            this.options.tempNames.templateName
        );
    }

    async cleanupTemporaryAssets(
        page: Page,
        testInfo: TestInfo,
        username: string,
        password: string,
        cleanupMode: string,
        suiteHadFailure: boolean
    ) {
        await this.closeDifyProxyPage();

        if (!shouldCleanupTemporaryAssets(cleanupMode, suiteHadFailure)) {
            addTestAnnotation(
                testInfo,
                '保留临时资源',
                `本次未自动删除临时应用「${this.options.tempNames.appName}」和模板「${this.options.tempNames.templateName}」。清理策略为「${cleanupMode}」，失败时保留资源以便排查问答日志、风险告警和审计记录。`
            );
            return;
        }

        const appDeleted = await this.deleteTemporaryApp(page, testInfo);
        if (!appDeleted) {
            const message = `临时应用「${this.options.tempNames.appName}」未删除成功，已跳过删除临时模板「${this.options.tempNames.templateName}」，避免模板仍被应用绑定时删除失败。`;
            addTestAnnotation(testInfo, '跳过模板清理', message);
            throw new Error(message);
        }
        await this.deleteTemporaryTemplate(page, testInfo, username, password);
    }

    private async selectExpectedQuickPrompt(aiDifyPage: AiDifyPage, sample: TSample) {
        await aiDifyPage.selectQuickPrompt(
            this.options.quickTab,
            sample.quickItem,
            sample.prompt!
        );
        return sample.prompt!;
    }

    private withUniquePromptMarker(prompt: string) {
        this.promptSequence += 1;
        return `${prompt} [e2e:${Date.now()}-${this.promptSequence}]`;
    }

    private async deleteTemporaryApp(page: Page, testInfo: TestInfo): Promise<boolean> {
        try {
            const llmPage = new LLMApplicationPage(page);
            await llmPage.goto();
            await llmPage.deleteAppIfExists(this.options.tempNames.appName);
            return true;
        } catch (error) {
            addTestAnnotation(
                testInfo,
                '清理失败',
                `删除临时应用「${this.options.tempNames.appName}」失败：${error instanceof Error ? error.message : String(error)}`
            );
            return false;
        }
    }

    private async deleteTemporaryTemplate(
        page: Page,
        testInfo: TestInfo,
        username: string,
        password: string
    ) {
        try {
            const templatePage = new StrategyTemplatePage(page);
            await templatePage.goto(username, password);
            await templatePage.waitForRowBindAppCount(this.options.tempNames.templateName, 0)
                .catch(async (error) => {
                    addTestAnnotation(
                        testInfo,
                        '清理模板绑定应用',
                        `模板「${this.options.tempNames.templateName}」绑定应用数未自动归零，尝试清空绑定后继续删除。原始错误：${error instanceof Error ? error.message : String(error)}`
                    );
                    const llmPage = new LLMApplicationPage(page);
                    await llmPage.goto();
                    await llmPage.expectAppAbsentAcrossPages(this.options.tempNames.appName);
                    await templatePage.goto(username, password);
                    await templatePage.clearTemplateBindAppsIfAny(this.options.tempNames.templateName);
                    await templatePage.waitForRowBindAppCount(this.options.tempNames.templateName, 0);
                });
            await templatePage.deleteTemplateIfExists(this.options.tempNames.templateName);
        } catch (error) {
            const message = `删除临时模板「${this.options.tempNames.templateName}」失败：${error instanceof Error ? error.message : String(error)}`;
            addTestAnnotation(
                testInfo,
                '清理失败',
                message
            );
            throw new Error(message);
        }
    }
}
