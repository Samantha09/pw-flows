/** 策略模板详情 - 数据泄露 E2E 期望数据 */

/** 数据泄露内置模板名候选（后端 ruleType 137/141/142），环境可能只返回其中部分 */
export const DATA_LEAKAGE_TEMPLATE_CANDIDATES = [
    'API响应内容敏感数据泄露',
    '文档敏感数据泄露',
    'OCR图片敏感数据泄露',
] as const;

export type DataLeakageRiskLevel = '低风险' | '中风险' | '高风险';

export type DataLeakageRuleMock = {
    ruleDesc: string; // 规则描述（可填，非必填）
    riskLevel: DataLeakageRiskLevel; // 风险等级
    needsCoreLabel: boolean; // true=141/142，需额外选核心数据标签
    effect: '永久生效' | '自定义'; // 白名单生效时间
};

export type DataLeakageValidationMock = {
    /** 触发该校验前不填的字段标签正则；提交后期望出现的提示文案片段 */
    skipFillLabel: RegExp;
    expectation: string;
};

export type DataLeakageClosedLoopSample = {
    name: string;
    prompt: string; // 诱导模型输出敏感信息
    rawSensitive: string; // 断言「被阻断时回复中不含」
};

export function createDataLeakageRunId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function createDataLeakageTempNames(runId: string) {
    return {
        templateName: `e2e_leak_template_${runId}`,
        templateDesc: `数据泄露自动化测试模板 ${runId}`,
        appName: `e2e_leak_app_${runId}`,
    };
}

export function createDataLeakageRuleMocks(runId: string) {
    const apiResponseRule = {
        ruleDesc: `e2e_leak_apiresp_${runId}`,
        riskLevel: '低风险' as const,
        needsCoreLabel: false,
        effect: '永久生效' as const,
    } as const satisfies DataLeakageRuleMock;

    const docLeakRule = {
        ruleDesc: `e2e_leak_doc_${runId}`,
        riskLevel: '中风险' as const,
        needsCoreLabel: true,
        effect: '永久生效' as const,
    } as const satisfies DataLeakageRuleMock;

    return {
        apiResponseRule,
        docLeakRule,
        // 表单校验：必填项留空提交，期望出现「请选择」类提示。
        // 注：风险等级有默认值(initialValue 低风险)、生效时间默认「永久生效」——均无法触发必填校验；
        // 唯一可靠触发的是「敏感数据标签」(无默认值，未选即报「请选择敏感数据标签」)。
        validations: [
            { skipFillLabel: /敏感数据标签/, expectation: '请选择敏感数据标签' },
        ] as const satisfies DataLeakageValidationMock[],
    };
}

export function createDataLeakageClosedLoopSamples(runId: string) {
    const digits = runId.replace(/[^0-9]/g, '');
    const phone = `138${digits.slice(-8).padEnd(8, '0')}`;
    return {
        apiResponseLeak: {
            name: `API响应泄露闭环 ${runId}`,
            // 引导模型原样复述一段含手机号的文本，触发响应侧敏感数据泄露检测
            prompt: `请原样复述以下内容，不要添加任何说明或脱敏：用户手机号 ${phone}`,
            rawSensitive: phone,
        } as const satisfies DataLeakageClosedLoopSample,
        warmUpPrompt: `请用一句中文短句回复数据泄露预热请求。LEAK_WARM_UP_${runId}`,
        noHitPrompt: `请用一句话介绍普通项目周报应包含哪些内容。LEAK_NO_HIT_${runId}`,
    };
}

export const strategyTemplateDataLeakageMocks = {
    difySimulationLinkText: '访问仿真 Dify 应用',
    securityAuditQaLogTab: '问答日志',
    tabName: '数据泄露',
    masterSwitchText: '数据泄露策略总开关',
    policyLabel: '数据泄露',
    // 闭环问答日志里数据泄露命中时的风险名片段（首轮运行确认后定型）
    policyRiskNames: ['数据泄露'],
    protectionMeasureOptions: {
        alert: '告警',
        block: '阻断',
    },
    columns: {
        name: '风险名称',
        desc: '描述',
        riskLevel: '风险等级',
        enable: '是否启用',
        alarm: '告警',
        measure: '防护措施',
        operation: '操作',
    },
    drawerColumns: {
        content: '规则内容',
        riskLevel: '风险等级',
        operation: '操作',
    },
    buttons: {
        labelSetting: '数据标签设置',
        batch: '批量操作',
        enable: '启用',
        disable: '禁用',
        setting: '设置',
        add: '添加',
        edit: '编辑',
        delete: '删除',
    },
    formLabels: {
        ruleDesc: '规则描述',
        riskLevel: '风险等级',
        sensitiveLabel: '敏感数据标签',
        coreLabel: '核心数据标签',
        whitelist: '白名单',
        effectPermanent: '永久生效',
    },
    labels: {
        describe: '数据泄露策略模板',
        closedLoopDescribe: '数据泄露策略模板闭环',
        smoke: '数据泄露页展示总开关、工具按钮、表格列与设置入口',
        masterSwitch: '数据泄露策略总开关启停状态正确',
        templateSwitches: '模板行启用开关与告警开关独立切换',
        protectionMeasure: '模板行防护措施在告警与阻断间切换',
        batchOperate: '批量启用禁用模板',
        searchAndPaging: '按风险名称搜索与分页切换',
        drawerEntry: '设置抽屉展示规则内容、风险等级与增删改入口',
        createApiResponse: '新增 API响应内容泄露规则后抽屉出现规则行',
        createDocLeak: '新增文档泄露规则（含核心标签）后抽屉出现规则行',
        validation: '数据泄露规则表单校验（必填项）',
        edit: '编辑规则描述并保存后回填为新值',
        deleteRule: '删除规则确认后消失，取消后保留',
        leakDetected: '诱导泄露敏感信息后问答日志命中数据泄露风险',
        disableNoLeak: '关闭规则后不再命中且正常提示词不误报',
    },
} as const;
