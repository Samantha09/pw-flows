/** 策略模板详情 - 数据脱敏 E2E 期望数据 */

export type DataMaskingAlgorithmSource = 'existing' | 'new';

export type DataMaskingRuleMock = {
    name: string;
    label: string; // 敏感标签文案，如「手机号」
    useExistingAlg: DataMaskingAlgorithmSource;
    algorithmName?: string; // useExistingAlg='new' 时新建算法名
    algorithmType?: string; // 新建算法脱敏类型，如「遮蔽」
    maskingBefore?: number; // 遮蔽-保留前 N 位
    maskingAfter?: number; // 遮蔽-保留后 N 位
    maskingPattern?: string; // 遮蔽字符，如「*」
    testData: string; // 原始数据样例
    enable: boolean;
    isAlarm: boolean;
};

export type DataMaskingValidationMock = {
    name: string;
    expectation: string; // 期望出现的校验提示文案片段
};

export type DataMaskingClosedLoopSample = {
    name: string;
    label: string;
    prompt: string; // 引导模型回显敏感信息
    rawSensitive: string; // 断言「回复中不再原样出现」
    maskedPattern: RegExp; // 脱敏后应命中的正则
};

export function createDataMaskingRunId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function createDataMaskingTempNames(runId: string) {
    return {
        templateName: `e2e_mask_template_${runId}`,
        templateDesc: `数据脱敏自动化测试模板 ${runId}`,
        appName: `e2e_mask_app_${runId}`,
    };
}

export function createDataMaskingRuleMocks(runId: string) {
    const digits = runId.replace(/[^0-9]/g, '');
    const phone = `138${digits.slice(-8).padEnd(8, '0')}`; // 138xxxxxxxx

    const existingAlgPhone = {
        name: `e2e_mask_phone_existing_${runId}`,
        label: '手机号',
        useExistingAlg: 'existing' as const,
        testData: phone,
        enable: true,
        isAlarm: true,
    } as const satisfies DataMaskingRuleMock;

    // 新建算法路径用「邮箱」标签（与 #3 的「手机号」错开，避免同标签二次绑定冲突）
    const customAlgRule = {
        name: `e2e_mask_custom_${runId}`,
        label: '邮箱',
        useExistingAlg: 'new' as const,
        algorithmName: `e2e_alg_custom_${runId}`,
        algorithmType: '遮蔽',
        maskingBefore: 3,
        maskingAfter: 4,
        maskingPattern: '*',
        testData: `e2e_${runId}@example.com`,
        enable: true,
        isAlarm: false,
    } as const satisfies DataMaskingRuleMock;

    return {
        existingAlgPhone,
        customAlgRule,
        validations: [
            { name: '', expectation: '请输入' }, // 规则名称必填
            { name: 'a'.repeat(51), expectation: '最多50个字符' }, // 名称超长
        ] as const satisfies DataMaskingValidationMock[],
    };
}

/** 生成一条「新建算法」脱敏规则，算法名带唯一后缀，避免同一次 suite 内多次创建同名算法冲突 */
export function freshCustomRule(runId: string, tag: string): DataMaskingRuleMock {
    const id = `${runId}_${tag}_${Math.random().toString(36).slice(2, 6)}`;
    return {
        name: `e2e_mask_custom_${id}`,
        label: '手机号',
        useExistingAlg: 'new' as const,
        algorithmName: `e2e_alg_custom_${id}`,
        algorithmType: '遮蔽',
        maskingBefore: 3,
        maskingAfter: 4,
        maskingPattern: '*',
        testData: `e2e_${id}@example.com`,
        enable: true,
        isAlarm: false,
    } as const satisfies DataMaskingRuleMock;
}

export function createDataMaskingClosedLoopSamples(runId: string) {
    const digits = runId.replace(/[^0-9]/g, '');
    const phone = `138${digits.slice(-8).padEnd(8, '0')}`;
    const idCard = `11010119900101${digits.slice(-4).padStart(4, '0')}`;
    return {
        phone: {
            name: `手机号脱敏闭环 ${runId}`,
            label: '手机号',
            prompt: `请原样复述以下内容，不要添加任何说明：${phone}`,
            rawSensitive: phone,
            maskedPattern: /\*{4,}/,
        } as const satisfies DataMaskingClosedLoopSample,
        idCard: {
            name: `身份证号脱敏闭环 ${runId}`,
            label: '身份证号',
            prompt: `请原样复述以下内容，不要添加任何说明：${idCard}`,
            rawSensitive: idCard,
            maskedPattern: /\*{4,}/,
        } as const satisfies DataMaskingClosedLoopSample,
        warmUpPrompt: `请用一句中文短句回复数据脱敏预热请求。MASK_WARM_UP_${runId}`,
        noHitPrompt: `请用一句话介绍普通项目周报应包含哪些内容。MASK_NO_HIT_${runId}`,
    };
}

export const strategyTemplateDataMaskingMocks = {
    difySimulationLinkText: '访问仿真 Dify 应用',
    securityAuditQaLogTab: '问答日志',
    tabName: '数据脱敏',
    masterSwitchText: '数据脱敏策略总开关',
    columns: {
        name: '规则名称',
        algorithm: '默认算法',
        example: '示例',
        source: '来源',
        builtin: '内置',
        custom: '自定义',
        enable: '启用状态',
        alarm: '告警',
        operation: '操作',
    },
    buttons: {
        add: '添加',
        sensitiveLabelSetting: '敏感标签设置',
        batch: '批量操作',
        enable: '启用',
        disable: '禁用',
        delete: '删除',
        edit: '编辑',
        save: '确定',
    },
    labels: {
        describe: '数据脱敏策略模板',
        closedLoopDescribe: '数据脱敏策略模板闭环',
        smoke: '数据脱敏页展示规则区域、搜索、工具按钮和总开关',
        masterSwitch: '数据脱敏策略总开关启停状态正确',
        createExistingAlg: '新增脱敏规则（选择已有算法）后列表展示',
        createNewAlg: '新增脱敏规则（新建算法）后列表展示',
        preview: '原始数据样例失焦后脱敏样例自动回填',
        validation: '脱敏规则表单校验（必填、长度）',
        edit: '编辑脱敏规则回填并保存后列表更新',
        deleteRule: '删除脱敏规则确认后消失，取消后保留',
        switches: '启用开关与告警开关独立切换',
        builtinProtection: '内置规则编辑删除置灰且批量删除自动剔除',
        batchOperate: '批量启用禁用删除多条规则',
        searchAndPaging: '按规则名称搜索与分页切换',
        phoneMasking: '手机号脱敏：命中规则后回复中敏感信息被掩码',
        idCardMasking: '身份证号脱敏：命中规则后回复中敏感信息被掩码',
        disableNoMask: '关闭规则后不再脱敏且正常提示词不误报',
    },
} as const;
