/** 策略模板详情 - 扫描防护（API_SCAN_PROTECTION / lafStrategyType=4）E2E 期望数据 */

/** 扫描防护 tab 内置规则名候选（capture 探针确认）。create 用第 1 条（接口高频访问≈ruleType 23，频率字段带默认值，易新建）。 */
export const SCANNING_PROTECTION_RULE_CANDIDATES = [
    '接口高频访问',
    '上传接口高频',
    '下载接口高频',
    '密码暴破',
] as const;

/** 扫描防护 tab 文案（前端 protectionSetting.strategyTemplate.tab.scanning_protection） */
export const SCANNING_PROTECTION_TAB = '扫描防护';

export function createScanningProtectionRunId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function createScanningProtectionTempNames(runId: string) {
    return {
        templateName: `e2e_sp_template_${runId}`,
        templateDesc: `扫描防护自动化测试模板 ${runId}`,
        appName: `e2e_sp_app_${runId}`,
    };
}

export const strategyTemplateScanningProtectionMocks = {
    tabName: SCANNING_PROTECTION_TAB,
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
        describe: '扫描防护策略模板',
        smoke: '扫描防护页展示工具按钮、表格列与设置入口',
        enable: '模板行启用开关切换正确',
        alarm: '模板行告警开关切换正确',
        batchOperate: '批量启用禁用模板',
        searchAndPaging: '按名称搜索与分页切换',
        drawerEntry: '设置抽屉展示规则内容、风险等级与增删改入口',
        create: 'UI 新建规则后抽屉出现规则行',
        validation: '规则表单校验（必填项未填报错）',
        edit: '编辑规则描述并保存后回填为新值',
        deleteRule: '删除规则确认后消失，取消后保留',
    },
} as const;
