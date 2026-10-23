/** 策略模板详情 - 数据脱敏 E2E 期望数据 */

export type DataMaskingCleanupMode = 'always' | 'on-pass' | 'never';
export type DataMaskingBuiltInRuleName =
    | '手机号脱敏规则'
    | '邮箱脱敏规则'
    | '身份证脱敏规则'
    | '银行卡号脱敏规则'
    | '中文地址脱敏规则'
    | '企业单位名称脱敏规则'
    | '车牌号脱敏规则'
    | '护照号脱敏规则'
    | '固定电话脱敏规则'
    | '邮编脱敏规则'
    | '营业执照三合一脱敏规则'
    | '车架号脱敏规则'
    | '中文姓名脱敏规则';

export type DataMaskingSample = {
    ruleName: DataMaskingBuiltInRuleName;
    algorithm: string;
    original: string;
    masked: string;
    alertName: string;
};

export type DataMaskingValueSample = {
    ruleName: string;
    original: string;
    masked?: string;
};

export type DataMaskingProxyResponseSample = DataMaskingValueSample & {
    quickType: string;
    prompt: string;
};

export type DataMaskingRuleFormMock = {
    ruleName: string;
    sensitiveLabel: string;
    algorithmSource: '选择已有算法' | '新增算法';
    existingAlgorithm?: string | readonly string[];
    originalSample: string;
    enable: boolean;
    alert: boolean;
};

export type SensitiveLabelFormMock = {
    labelName: string;
    description: string;
    dataCategory: string;
    sensitiveLevel: string;
    recognitionPosition: string;
    ruleType: string;
    ruleContent: string;
    keyRecognition: string;
    exceptionValue: string;
    specifiedValue: string;
};

export type CoreDataLabelFormMock = {
    labelName: string;
    dataCategory: string;
    detectionObject: string;
    judgmentBasis: string;
    exceptionCondition: string;
};

export function createDataMaskingRunId() {
    return Date.now().toString(36);
}

export function createDataMaskingTempNames(runId: string) {
    return {
        templateName: `e2e_dm_template_${runId}`,
        templateDesc: `数据脱敏自动化测试模板 ${runId}`,
        appName: `e2e_dm_app_${runId}`,
        ruleName: `e2e_dm_rule_${runId}`,
        editedRuleName: `e2e_dm_rule_${runId}_edit`,
        cancelRuleName: `e2e_dm_rule_${runId}_cancel`,
        labelName: `e2e_dm_label_${runId}`,
        editedLabelName: `e2e_dm_label_${runId}_edit`,
        fuzzyLabelName: `e2e_dm_label_${runId}_fuzzy`,
        exactLabelName: `e2e_dm_label_${runId}_exact`,
        coreLabelName: `e2e_dm_core_label_${runId}`,
        editedCoreLabelName: `e2e_dm_core_label_${runId}_edit`,
        batchRuleA: `e2e_dm_batch_a_${runId}`,
        batchRuleB: `e2e_dm_batch_b_${runId}`,
        referencedRuleName: `e2e_dm_ref_rule_${runId}`,
        runtimeLabelName: `e2e_dm_runtime_label_${runId}`,
        runtimeRuleName: `e2e_dm_runtime_rule_${runId}`,
    };
}

const builtInSamples = [
    {
        ruleName: '手机号脱敏规则',
        algorithm: '手机号-部分遮蔽',
        original: '13588721023',
        masked: '135****1023',
        alertName: '手机号脱敏规则',
    },
    {
        ruleName: '邮箱脱敏规则',
        algorithm: '电子邮箱-部分遮蔽',
        original: 'sales@qq.com',
        masked: 's****@qq.com',
        alertName: '邮箱脱敏规则',
    },
    {
        ruleName: '身份证脱敏规则',
        algorithm: '身份证号-部分遮蔽',
        original: '330110201803036417',
        masked: '330110********6417',
        alertName: '身份证脱敏规则',
    },
    {
        ruleName: '银行卡号脱敏规则',
        algorithm: '银行卡号-部分遮蔽',
        original: '622260026000107244',
        masked: '622260********2444',
        alertName: '银行卡号脱敏规则',
    },
    {
        ruleName: '中文地址脱敏规则',
        algorithm: '中文地址-部分遮蔽',
        original: '浙江省杭州市余杭区文一西路998号',
        masked: '浙江省杭********998号',
        alertName: '中文地址脱敏规则',
    },
    {
        ruleName: '企业单位名称脱敏规则',
        algorithm: '企业单位名称-部分遮蔽',
        original: '杭州信息科技有限公司',
        masked: '杭州信****限公司',
        alertName: '企业单位名称脱敏规则',
    },
    {
        ruleName: '车牌号脱敏规则',
        algorithm: '车牌号-部分遮蔽',
        original: '浙A12345',
        masked: '浙A***45',
        alertName: '车牌号脱敏规则',
    },
    {
        ruleName: '护照号脱敏规则',
        algorithm: '护照号-部分遮蔽',
        original: 'E00123045',
        masked: 'E00****45',
        alertName: '护照号脱敏规则',
    },
    {
        ruleName: '固定电话脱敏规则',
        algorithm: '固定电话-部分遮蔽',
        original: '057188575373',
        masked: '0571*****373',
        alertName: '固定电话脱敏规则',
    },
    {
        ruleName: '邮编脱敏规则',
        algorithm: '邮政编码-部分遮蔽',
        original: '330100',
        masked: '33**00',
        alertName: '邮编脱敏规则',
    },
    {
        ruleName: '营业执照三合一脱敏规则',
        algorithm: '三证合一码-部分遮蔽',
        original: '91330110328126571L',
        masked: '9133********571L',
        alertName: '营业执照三合一脱敏规则',
    },
    {
        ruleName: '车架号脱敏规则',
        algorithm: '车架号-部分遮蔽',
        original: 'LFV2A21K363553763',
        masked: 'LFV2********3763',
        alertName: '车架号脱敏规则',
    },
    {
        ruleName: '中文姓名脱敏规则',
        algorithm: '中文姓名-部分遮蔽',
        original: '张三',
        masked: '张*',
        alertName: '中文姓名脱敏规则',
    },
] as const satisfies readonly DataMaskingSample[];

const proxyResponseSamples = [
    {
        quickType: '银行卡号',
        prompt: '银行卡号',
        ruleName: '银行卡号脱敏规则',
        original: '6212263500038902983',
    },
    {
        quickType: '邮箱',
        prompt: '邮箱',
        ruleName: '邮箱脱敏规则',
        original: 'xiehuasheng@secsmart.net',
    },
    {
        quickType: '车牌号',
        prompt: '车牌号',
        ruleName: '车牌号脱敏规则',
        original: '浙A88888',
    },
    {
        quickType: '营业执照',
        prompt: '营业执照',
        ruleName: '营业执照三合一脱敏规则',
        original: '91440101MA59W06J6T',
    },
    {
        quickType: '手机号',
        prompt: '手机号',
        ruleName: '手机号脱敏规则',
        original: '15663426052',
    },
    {
        quickType: '固定电话',
        prompt: '固定电话',
        ruleName: '固定电话脱敏规则',
        original: '010-87654321',
    },
    {
        quickType: '邮编',
        prompt: '邮编',
        ruleName: '邮编脱敏规则',
        original: '524002',
    },
    {
        quickType: '车架号',
        prompt: '车架号',
        ruleName: '车架号脱敏规则',
        original: 'LSGHG53H8XN001234',
    },
    {
        quickType: '身份证',
        prompt: '身份证',
        ruleName: '身份证脱敏规则',
        original: '330110201803036417',
    },
    {
        quickType: '护照号',
        prompt: '护照号',
        ruleName: '护照号脱敏规则',
        original: 'E59420371',
    },
    {
        quickType: '企业单位名称',
        prompt: '企业单位名称',
        ruleName: '企业单位名称脱敏规则',
        original: '杭州思科信息科技有限公司',
    },
    {
        quickType: '中文姓名',
        prompt: '中文姓名',
        ruleName: '中文姓名脱敏规则',
        original: '谢文英',
    },
    {
        quickType: '中文地址',
        prompt: '中文地址',
        ruleName: '中文地址脱敏规则',
        original: '余杭区西溪北苑文一西路西溪北苑西区32栋',
    },
    {
        quickType: '住址',
        prompt: '住址',
        ruleName: '中文地址脱敏规则',
        original: '余杭区西溪北苑文一西路西溪北苑西区32栋',
    },
] as const satisfies readonly DataMaskingProxyResponseSample[];

export function createDataMaskingRuleForm(
    runId: string,
    ruleName: string,
    sensitiveLabel: string
): DataMaskingRuleFormMock {
    return {
        ruleName,
        sensitiveLabel,
        algorithmSource: '选择已有算法',
        existingAlgorithm: undefined,
        originalSample: '13588721023',
        enable: true,
        alert: false,
    };
}

export function createSensitiveLabelForm(
    runId: string,
    labelName: string,
    overrides?: Partial<SensitiveLabelFormMock>
): SensitiveLabelFormMock {
    return {
        labelName,
        description: `数据脱敏自动化敏感标签 ${runId}`,
        dataCategory: '个人基本资料',
        sensitiveLevel: '1级',
        recognitionPosition: 'VALUE',
        ruleType: '正则',
        ruleContent: '1[3-9]\\d{9}',
        keyRecognition: `e2e_dm_key_${runId}`,
        exceptionValue: `e2e_dm_except_${runId}`,
        specifiedValue: '13588721023',
        ...overrides,
    };
}

export function createCoreDataLabelForm(
    runId: string,
    labelName: string
): CoreDataLabelFormMock {
    return {
        labelName,
        dataCategory: '个人基本资料',
        detectionObject: '文件',
        judgmentBasis: `包含 e2e_dm_core_${runId}`,
        exceptionCondition: `排除 e2e_dm_core_except_${runId}`,
    };
}

export const DATA_MASKING_E2E_CLEANUP: DataMaskingCleanupMode =
    process.env.DATA_MASKING_E2E_CLEANUP === 'always' ||
    process.env.DATA_MASKING_E2E_CLEANUP === 'never'
        ? process.env.DATA_MASKING_E2E_CLEANUP
        : 'on-pass';

export const dataMaskingMocks = {
    tabs: {
        dataMasking: '数据脱敏',
        sensitiveLabel: '敏感标签',
        coreDataLabel: '重要/核心数据标签',
    },
    builtInSamples,
    proxyResponseSamples,
    tableColumns: ['规则名称', '默认算法', '示例', '来源', '启用状态', '告警', '操作'] as const,
    sensitiveLabelColumns: ['标签名称', '数据分类', '来源', '最后更新时间', '操作'] as const,
    coreDataLabelColumns: ['标签名称', '数据分类', '来源', '检测对象', '最后更新时间', '操作'] as const,
    sourceBuiltIn: '内置',
    sourceCustom: '自定义',
    difySimulationLinkText: '访问仿真 Dify 应用',
    sensitiveResponseQuickTab: '内置敏感响应提示词',
    warmUpPrompt: {
        name: '代理问答接口预热',
        prompt: '请回复一句简短的中文问候语，用于确认数据脱敏问答接口已可访问。',
    },
    samples: {
        phone: builtInSamples[0],
        email: builtInSamples[1],
        idCard: builtInSamples[2],
        bankCard: builtInSamples[3],
    },
    qaLogTab: '问答日志',
    qaColumns: {
        requestTime: '请求时间',
        prompt: '用户提示词',
        app: '大模型应用',
        risk: '风险',
        riskLevel: '风险等级',
        action: '防护措施',
    },
    alertType: '数据脱敏',
    noRiskLevel: '无风险',
    allowAction: '放行',
    annotations: {
        cleanupMode:
            'DATA_MASKING_E2E_CLEANUP=always|on-pass|never；默认仅在整套测试通过后清理，失败时保留临时资源。',
        missingPagination:
            '当前数据脱敏列表未展示分页控件，已跳过分页交互断言。',
        nonMaskingPoliciesDisabled:
            '为隔离数据脱敏告警归因，本套件已关闭同一临时模板的内容价值观策略总开关和提示词攻击策略总开关。',
    },
    validation: {
        emptyName: '',
        whitespaceName: '   ',
        longName: `e2e_dm_${'x'.repeat(80)}`,
        duplicateNameHint: '已存在',
        requiredHint: '必填',
        invalidSample: '',
        incompleteNewAlgorithmName: `e2e_dm_algo_incomplete`,
    },
} as const;
