/** 策略模板详情 - 访问控制（InterfaceProtect）E2E 期望数据
 *  三个子 tab：基础访问控制 / 黑名单 / 流控，共用同一 Table 组件，靠 activeKey 区分。 */

export type AccessControlActiveKey = 'accessControl' | 'black' | 'networkTraffic';

/** 子 tab 在 UI 上的文案 */
export const ACCESS_CONTROL_SUB_TAB: Record<AccessControlActiveKey, string> = {
    accessControl: '基础访问控制',
    black: '黑名单',
    networkTraffic: '流量控制',
};

export type AccessControlRuleMock = {
    name: string; // 规则名称（必填）
    remark: string; // 规则描述（可选）
    /** 防护措施：block=阻断，pass=放行（基础访问控制） */
    protection?: 'block' | 'pass';
    /** 优先级（数字字符串，基础访问控制） */
    priority?: string;
    /** 生效时间：permanent=永久，custom=自定义（基础访问控制） */
    effectiveTime?: 'permanent' | 'custom';
    /** 规则条件（基础访问控制）；每条 = 条件选项 + 逻辑符 + 值 */
    conditions?: AccessControlConditionMock[];
};

export type AccessControlConditionMock = {
    /** 条件选项，如 "账号"、"请求方式"、"请求路径" 等 */
    option: string;
    /** 逻辑符，如 "等于"、"包含"、"不等于" 等 */
    operator: string;
    /** 匹配值（textarea，支持多行多个） */
    value: string;
};

export type AccessControlValidationMock = {
    /** 触发该校验前不填的字段标签正则；提交后期望出现的提示文案片段 */
    skipFillLabel: RegExp;
    expectation: string;
};

export type AccessControlClosedLoopSample = {
    name: string;
    prompt: string;
    /** 断言「被阻断时回复中不含」的原文片段（accessControl/black 用） */
    rawSensitive?: string;
};

export function createAccessControlRunId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 模板/应用用固定名（跨运行复用，永远只保留一个）；runId 仅用于规则名（每用例独立、用后清理）。 */
export function createAccessControlTempNames(runId: string) {
    void runId;
    return {
        templateName: `e2e_ac_template`,
        templateDesc: `访问控制自动化测试模板`,
        appName: `e2e_ac_app`,
    };
}

export function createAccessControlRuleMocks(runId: string) {
    const accessControlRule = {
        name: `e2e_ac_rule_${runId}`,
        remark: `e2e_ac_remark_${runId}`,
    } as const satisfies AccessControlRuleMock;

    const blackRule = {
        name: `e2e_ac_black_${runId}`,
        remark: `e2e_ac_black_remark_${runId}`,
    } as const satisfies AccessControlRuleMock;

    const networkTrafficRule = {
        name: `e2e_ac_flow_${runId}`,
        remark: `e2e_ac_flow_remark_${runId}`,
    } as const satisfies AccessControlRuleMock;

    return {
        accessControlRule,
        blackRule,
        networkTrafficRule,
        // 表单校验：必填项「规则名称」留空提交，期望出现「请输入」。
        // 其余字段均有默认值（防护默认阻断、优先级默认、生效时间默认永久、流控默认吞吐量但有阈值必填——单独处理）。
        validations: [
            { skipFillLabel: /规则名称/, expectation: '请输入' },
        ] as const satisfies AccessControlValidationMock[],
    };
}

export function createAccessControlClosedLoopSamples(runId: string) {
    return {
        // 基础访问控制：按接口阻断 → 命中对话接口时回复被阻断
        accessControlBlock: {
            name: `基础访问控制阻断闭环 ${runId}`,
            prompt: `请用一句中文回复访问控制闭环测试。AC_BLOCK_${runId}`,
        } as const satisfies AccessControlClosedLoopSample,
        // 黑名单：按接口阻断
        blackBlock: {
            name: `黑名单阻断闭环 ${runId}`,
            prompt: `请用一句中文回复黑名单闭环测试。AC_BLACK_${runId}`,
        } as const satisfies AccessControlClosedLoopSample,
        // 流控：低阈值限流 → 突发请求被限流
        networkTrafficLimit: {
            name: `流控限流闭环 ${runId}`,
            prompt: `请用一句中文回复流控闭环测试。AC_FLOW_${runId}`,
        } as const satisfies AccessControlClosedLoopSample,
        warmUpPrompt: `请用一句中文短句回复访问控制预热请求。AC_WARM_UP_${runId}`,
        noHitPrompt: `请用一句话介绍普通项目周报应包含哪些内容。AC_NO_HIT_${runId}`,
    };
}

export const strategyTemplateAccessControlMocks = {
    tabName: '访问控制',
    policyLabel: '访问控制',
    difySimulationLinkText: '访问仿真 Dify 应用',
    securityAuditQaLogTab: '问答日志',
    subTabs: ACCESS_CONTROL_SUB_TAB,
    // 闭环问答日志里访问控制命中时的措施片段
    blockActions: ['阻断', '拒绝', '拦截'],
    rateLimitActions: ['限流', '阻断', '拒绝', '拦截'],
    columns: {
        name: '规则名称',
        priority: '优先级',
        app: '应用',
        remark: '规则描述',
        status: '状态',
        alarm: '告警开关',
        protection: '防护',
        lastModifyTime: '最后更新时间',
        operation: '操作',
    },
    formLabels: {
        name: '规则名称',
        remark: '规则描述',
        protection: '防护',
        priority: '优先级',
        effectiveTime: '生效时间',
        permanent: '永久',
        pass: '放行',
        block: '阻断',
        rateLimitType: '限流类型',
        rateLimitDelay: '延时',
        requestInterval: '请求间隔',
        alarmSwitch: '告警开关',
        enable: '确定启用',
    },
    buttons: {
        add: '添加',
        batch: '更多操作',
        enable: '启用',
        disable: '停用',
        delete: '删除',
        edit: '编辑',
    },
    labels: {
        crudDescribe: '访问控制策略模板（基础访问控制/黑名单/流控）',
        closedLoopDescribe: '访问控制策略模板闭环',
        smoke: '{tab} 展示新增、批量操作按钮与表格列',
        statusSwitch: '{tab} 行状态开关独立切换',
        alarmSwitch: '{tab} 行告警开关独立切换',
        protection: '{tab} 行防护措施在放行与阻断间切换',
        batchOperate: '{tab} 批量启用禁用规则',
        searchAndPaging: '{tab} 按规则名称搜索与分页',
        create: '{tab} 新增规则后表格出现规则行',
        validation: '{tab} 规则表单校验（规则名称必填）',
        edit: '{tab} 编辑规则描述并保存后回填为新值',
        deleteRule: '{tab} 删除规则确认后消失，取消后保留',
        blockDetected: '{tab} 阻断规则生效后问答日志命中拦截',
        rateLimitDetected: '流控规则生效后突发请求被限流',
    },
} as const;
