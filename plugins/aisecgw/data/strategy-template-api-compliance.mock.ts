/** 策略模板详情 - API合规（ruleType 139 / API_COMPLIANCE_CHECK / lafStrategyType=3）E2E 期望数据 */

/** API合规 tab 内置模板名候选。capture 探针确认：522 = 「API参数合规性检测」(ruleType 139)。 */
export const API_COMPLIANCE_TEMPLATE_CANDIDATES = [
    'API参数合规性检测',
] as const;

/** API合规 tab 文案（前端 protectionSetting.strategyTemplate.tab.api_compliance） */
export const API_COMPLIANCE_TAB = 'API合规';

export type ApiComplianceRiskLevel = '低风险' | '中风险' | '高风险';

/** ruleType 139 规则的播种参数（UI 表单因 riskLevelV2 字典 404 无法用，改走 API）。 */
export type ApiComplianceRuleMock = {
    ruleDesc: string; // policyDesc，抽屉定位 + 列表回收 ruleId 的锚点
    riskLevel: ApiComplianceRiskLevel;
    /** 请求侧检测目标：jsonPath + 规则类型（existence/fixedValue/type/length...）。闭环用 existence 触发违规。 */
    requestTargets: ReadonlyArray<{ jsonPath: string; ruleType: 'existence' | 'nonEmpty' | 'fixedValue' | 'type' | 'length' }>;
};

export type ApiComplianceValidationMock = {
    /** 触发校验前不填的字段标签正则；提交后期望出现的提示文案片段。ruleType 139 的 apiPath 必填→「请选择」。 */
    skipFillLabel: RegExp;
    expectation: string;
};

export type ApiComplianceClosedLoopSample = {
    name: string;
    /** 规则要求请求体含此 jsonPath（existence:mustExist）；正常对话请求不含→违规命中 */
    apiPathJsonPath: string;
    prompt: string; // 普通对话即可（违规由「缺字段」触发，非由 prompt 内容触发）
};

export function createApiComplianceRunId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function createApiComplianceTempNames(runId: string) {
    return {
        templateName: `e2e_ac_template_${runId}`,
        templateDesc: `API合规自动化测试模板 ${runId}`,
        appName: `e2e_ac_app_${runId}`,
    };
}

export function createApiComplianceRuleMocks(runId: string) {
    const apiParamRule = {
        ruleDesc: `e2e_ac_rule_${runId}`,
        riskLevel: '低风险' as const,
        requestTargets: [{ jsonPath: '$.e2e_required_field', ruleType: 'existence' as const }],
    } as const satisfies ApiComplianceRuleMock;

    return {
        apiParamRule,
        // 表单校验：apiPath 必填（Select，无默认值）→ 不填提交报「请选择」。
        // 注：riskLevel 虽也必填但字典 404 为空，统一走 API 播种，不在 UI 创建；此处只验 apiPath。
        validations: [
            { skipFillLabel: /指定API|接口/, expectation: '请选择' },
        ] as const satisfies ApiComplianceValidationMock[],
    };
}

export function createApiComplianceClosedLoopSamples(runId: string) {
    return {
        paramViolation: {
            name: `API合规参数违规闭环 ${runId}`,
            // 规则要求请求体含 $.e2e_required_field（existence:mustExist）；Dify 对话请求体无此字段→违规
            apiPathJsonPath: '$.e2e_required_field',
            prompt: `请用一句中文短句介绍你自己。AC_CL_${runId}`,
        } as const satisfies ApiComplianceClosedLoopSample,
        warmUpPrompt: `请用一句中文短句回复 API 合规预热请求。AC_WARMUP_${runId}`,
        noHitPrompt: `请用一句话介绍普通项目周报应包含哪些内容。AC_NOHIT_${runId}`,
    };
}

export const strategyTemplateApiComplianceMocks = {
    tabName: API_COMPLIANCE_TAB,
    difySimulationLinkText: '访问仿真 Dify 应用',
    securityAuditQaLogTab: '问答日志',
    policyLabel: 'API合规',
    // 闭环问答日志里 API合规命中时的风险名片段
    policyRiskNames: ['API参数合规', 'API合规'],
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
        apiPath: '指定API',
        requestCheck: '请求检测',
        responseCheck: '响应检测',
        whitelist: '白名单',
        effectPermanent: '永久生效',
    },
    labels: {
        describe: 'API合规策略模板',
        closedLoopDescribe: 'API合规策略模板闭环',
        smoke: 'API合规页展示工具按钮、表格列与设置入口',
        enable: '模板行启用开关切换正确',
        alarm: '模板行告警开关切换正确',
        protectionMeasure: 'API参数合规性检测防护措施在告警与阻断间切换',
        batchOperate: '批量启用禁用模板',
        searchAndPaging: '按名称搜索与分页切换',
        drawerEntry: '设置抽屉展示规则内容、风险等级与增删改入口',
        create: 'UI 新建 API参数合规性检测 规则后抽屉出现规则行',
        validation: 'API参数合规性检测规则表单校验（apiPath 必填）',
        edit: '编辑规则描述并保存后回填为新值',
        deleteRule: '删除规则确认后消失，取消后保留',
        closedLoopHit: '参数违规请求命中 API参数合规 风险',
        closedLoopDisable: '关闭规则后不再命中且不误报',
    },
} as const;
