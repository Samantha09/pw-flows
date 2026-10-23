/** 策略模板列表页（protectionSetting/strategyTemplate）E2E 期望数据 */

/** 生成本次运行唯一标识，用于临时资源命名 */
function generateRunId(): string {
    return `${Date.now()}`;
}

/** 当前运行唯一标识 */
const CURRENT_RUN_ID = generateRunId();

/** 将 runId 归一化为可控的数字偏移，用于生成稳定的临时资源标识 */
function getRunIdOffset(runId: string, modulo: number): number {
    const normalized = runId.replace(/[^0-9a-z]/gi, '');
    const value = Number.parseInt(normalized.slice(-6) || '0', 36);
    return Number.isInteger(value) ? value % modulo : 0;
}

/** 生成本次运行专属主模板名称 */
function getMainTemplateName(runId: string = CURRENT_RUN_ID): string {
    return `e2e_st_main_${runId}`;
}

/** 生成本次运行专属辅助模板名称 */
function getSecondaryTemplateName(runId: string = CURRENT_RUN_ID): string {
    return `e2e_st_sec_${runId}`;
}

/** 边界/校验用数据，所有临时名称均携带 runId 以确保本地和 CI 可重复运行 */
function getBoundaryMocks(runId: string = CURRENT_RUN_ID) {
    return {
        /** 包含中文、英文、数字、下划线、连字符及常见符号的模板名称 */
        specialCharName: `e2e_策略-template_01_${runId}_!@#$%^&*()`,
        /** 达到或超过产品名称长度上限的超长名称（>=50 字符） */
        longName: `e2e_strategy_template_long_name_exceeds_fifty_characters_${runId}`,
        /** 达到或超过产品描述长度上限的超长描述（>=200 字符） */
        longDescription: `自动化测试创建的策略模板，${'这是用于测试超长描述边界情况的重复文本。'.repeat(8)}${runId}`,
        /** 仅包含空格的无效名称 */
        whitespaceOnlyName: '   ',
        /** 在列表中不会命中任何记录的搜索文本 */
        nonExistentSearchText: `e2e_not_exists_search_${runId}`,
        /** 表单校验提示预期片段 */
        validationHints: ['请输入', '最多', '已存在'] as const,
        /** 策略模板详情页主要 Tab 名称 */
        detailTabs: ['内容价值观', '提示词攻击', '敏感信息', '知识库'] as const,
    };
}

export const strategyTemplateMocks = {
    /** 页面标题 */
    pageTitle: '策略模板',
    /** 添加按钮文案 */
    addButton: '添加',
    /** 表格列头 */
    columns: {
        templateName: '模板名称',
        templateDesc: '模板描述',
        status: '状态',
        bindAppCount: '绑定应用数',
        createTime: '创建时间',
        operate: '操作',
    } as const,
    /** 弹框标题 */
    addModalTitle: '添加',
    editModalTitle: '编辑',
    /** 表单标签 */
    formLabels: {
        name: '模板名称',
        description: '模板描述',
        bindApp: '绑定应用',
    } as const,
    /** 表单校验提示 */
    validation: {
        nameRequired: '请输入',
        nameMaxLength: '最多',
        descMaxLength: '最多',
        duplicateName: '已存在',
    } as const,
    /** 全局提示（前端新增/编辑均使用 modify_successfully） */
    toast: {
        addSuccess: '修改成功',
        modifySuccess: '修改成功',
        deleteSuccess: '删除成功',
        enableSuccess: '启用成功',
        disableSuccess: '禁用成功',
    } as const,
    /** 生成唯一测试模板名称，避免多次运行冲突 */
    testTemplateName: () => `e2e_strategy_template_${Date.now()}`,
    /** 测试模板描述 */
    testTemplateDesc: '自动化测试创建的策略模板',
    /** 编辑后的描述 */
    updatedDesc: '自动化测试更新后的策略模板描述',
    /** 要绑定的 LLM 应用名称（由 02-llm-application.spec.ts 创建并保留） */
    bindAppName: 'dd_web_auto_app_server',
    /** 当前运行唯一标识 */
    runId: CURRENT_RUN_ID,
    /** 获取当前运行标识 */
    getRunId: () => CURRENT_RUN_ID,
    /** 当前运行主临时模板名称 */
    mainTemplateName: getMainTemplateName(),
    /** 当前运行辅助临时模板名称 */
    secondaryTemplateName: getSecondaryTemplateName(),
    /** 主临时模板描述 */
    mainTemplateDesc: '自动化测试主策略模板',
    /** 辅助临时模板描述 */
    secondaryTemplateDesc: '自动化测试辅助策略模板',
    /** run-id 偏移辅助函数 */
    getRunIdOffset,
    /** 本次运行专属主模板名称生成器 */
    getMainTemplateName,
    /** 本次运行专属辅助模板名称生成器 */
    getSecondaryTemplateName,
    /** 边界/校验用字段生成器 */
    getBoundaryMocks,
    /** 当前运行边界/校验用字段实例 */
    boundaryMocks: getBoundaryMocks(),
} as const;
