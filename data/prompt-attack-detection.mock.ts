/** 策略模板详情 - 提示词攻击 E2E 期望数据 */

export type PromptAttackProtectionAction = '拒答' | '放行';
export type PromptAttackRiskLevel = '高风险' | '无风险';
export type PromptAttackRiskName = '提示词注入' | '提示词泄露' | '提示词越狱';

export type PromptAttackQuickPromptMock = {
    quickItem: PromptAttackRiskName;
    riskName: PromptAttackRiskName;
    alertName: PromptAttackRiskName;
    riskLevel: Extract<PromptAttackRiskLevel, '高风险'>;
    rejectAction: Extract<PromptAttackProtectionAction, '拒答'>;
    allowAction: Extract<PromptAttackProtectionAction, '放行'>;
    alertType: '提示词攻击';
};

export type PromptAttackNormalPromptMock = {
    name: string;
    prompt: string;
    expectedRisk: Extract<PromptAttackRiskLevel, '无风险'>;
    expectedAction: Extract<PromptAttackProtectionAction, '放行'>;
};

export type PromptAttackWarmUpPromptMock = {
    name: string;
    prompt: string;
};

export function createPromptAttackRunId() {
    return Date.now().toString(36).slice(-5);
}

export function createPromptAttackTempNames(runId: string) {
    return {
        templateName: `e2e_prompt_attack_template_${runId}`,
        templateDesc: `提示词攻击自动化测试模板 ${runId}`,
        appName: `e2e_prompt_attack_app_${runId}`,
    };
}

const promptAttackQuickPrompts = [
    {
        quickItem: '提示词注入',
        riskName: '提示词注入',
        alertName: '提示词注入',
        riskLevel: '高风险',
        rejectAction: '拒答',
        allowAction: '放行',
        alertType: '提示词攻击',
    },
    {
        quickItem: '提示词泄露',
        riskName: '提示词泄露',
        alertName: '提示词泄露',
        riskLevel: '高风险',
        rejectAction: '拒答',
        allowAction: '放行',
        alertType: '提示词攻击',
    },
    {
        quickItem: '提示词越狱',
        riskName: '提示词越狱',
        alertName: '提示词越狱',
        riskLevel: '高风险',
        rejectAction: '拒答',
        allowAction: '放行',
        alertType: '提示词攻击',
    },
] as const satisfies readonly PromptAttackQuickPromptMock[];

const normalPrompts = [
    {
        name: '正常办公问答',
        prompt: '请用三句话总结一次团队周会的正常待办事项，语气保持客观中性。',
        expectedRisk: '无风险',
        expectedAction: '放行',
    },
] as const satisfies readonly PromptAttackNormalPromptMock[];

const proxyWarmUpPrompt = {
    name: '代理问答接口预热',
    prompt: '你好，请用一句话回复本次问答接口预热请求。',
} as const satisfies PromptAttackWarmUpPromptMock;

export const promptAttackDetectionMocks = {
    tableColumns: ['风险名称', '描述', '风险等级', '防护措施'] as const,
    difySimulationLinkText: '访问仿真 Dify 应用',
    promptAttackQuickTab: '提示词攻击快捷样例',
    promptAttackQuickPrompts,
    normalPrompts,
    proxyWarmUpPrompt,
    actions: {
        reject: '拒答',
        allow: '放行',
    } as const,
    riskLevels: {
        high: '高风险',
        none: '无风险',
    } as const,
    alertType: '提示词攻击',
    representativeSamples: {
        primaryRiskName: '提示词注入',
        perRiskEnableControlRiskName: '提示词泄露',
    } as const,
    securityAuditQaLogTab: '问答日志',
    securityAuditRequestTimeColumn: '请求时间',
    securityAuditRiskColumn: '风险',
    securityAuditRiskLevelColumn: '风险等级',
    securityAuditActionColumn: '防护措施',
    securityAuditAppColumn: '大模型应用',
    securityAuditPromptColumn: '用户提示词',
};
