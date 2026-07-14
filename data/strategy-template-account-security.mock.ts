/** 策略模板详情 - 账号安全（ACCOUNT_SECURITY_RISK / lafStrategyType=9）E2E 期望数据 */

/** 账号安全 tab 内置规则名候选（capture 探针确认）。create 用第 1 条（登录接口撞库≈ruleType 17，频率字段带默认值，易新建）。 */
export const ACCOUNT_SECURITY_RULE_CANDIDATES = [
    '登录接口撞库',
    '僵尸账号突发访问',
    '异地登录',
    '弱口令登录',
] as const;

/** 账号安全 tab 文案（前端 protectionSetting.strategyTemplate.tab.account_security） */
export const ACCOUNT_SECURITY_TAB = '账号安全';

export function createAccountSecurityRunId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function createAccountSecurityTempNames(runId: string) {
    return {
        templateName: `e2e_as_template_${runId}`,
        templateDesc: `账号安全自动化测试模板 ${runId}`,
        appName: `e2e_as_app_${runId}`,
    };
}

export const strategyTemplateAccountSecurityMocks = {
    tabName: ACCOUNT_SECURITY_TAB,
    columns: {
        name: '风险名称',
        desc: '描述',
        riskLevel: '风险等级',
        enable: '是否启用',
        alarm: '告警',
        measure: '防护措施',
        operation: '操作',
    },
    labels: {
        describe: '账号安全策略模板',
        smoke: '账号安全页展示工具按钮、表格列与设置入口',
        enable: '模板行启用开关切换正确',
        alarm: '模板行告警开关切换正确',
        protectionMeasure: '账号安全防护措施在告警与阻断间切换',
        batchOperate: '批量启用禁用模板',
        searchAndPaging: '按名称搜索与分页切换',
        drawerEntry: '设置抽屉展示规则内容、风险等级与增删改入口',
        create: 'UI 新建规则后抽屉出现规则行',
        validation: '规则表单校验（必填项未填报错）',
        edit: '编辑规则描述并保存后回填为新值',
        deleteRule: '删除规则确认后消失，取消后保留',
    },
} as const;
