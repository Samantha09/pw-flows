/**
 * 从 login.env 中的 BASE_URL 解析代理主机（IP 或域名）。
 * login.env 由 playwright.config.ts 在测试启动时加载到 process.env。
 */
function getBaseUrlHost(): string {
    const baseUrl = (process.env.BASE_URL || 'https://YOUR_HOST_IP:YOUR_PORT').replace(/\/$/, '');
    try {
        return new URL(baseUrl).hostname;
    } catch {
        const match = baseUrl.match(/^(?:https?:\/\/)?([^/:]+)/);
        return match?.[1] ?? 'YOUR_HOST_IP';
    }
}

const PROXY_HOST = getBaseUrlHost();

/** 从 login.env 中的 TEST_SERVICE_URL 解析源站地址（协议 / 主机 / 端口） */
function getTestServiceAddress(): LLMAppAddressMock {
    const serviceUrl = (process.env.TEST_SERVICE_URL || 'http://172.16.39.30:8080/').replace(/\/$/, '');
    try {
        const parsed = new URL(
            serviceUrl.startsWith('http://') || serviceUrl.startsWith('https://')
                ? serviceUrl
                : `http://${serviceUrl}`
        );
        const protocol = parsed.protocol === 'https:' ? 'HTTPS' : 'HTTP';
        const port = parsed.port
            ? Number(parsed.port)
            : protocol === 'HTTPS'
              ? 443
              : 80;
        return { protocol, host: parsed.hostname, port };
    } catch {
        return { protocol: 'HTTP', host: '172.16.39.30', port: 8080 };
    }
}

const TARGET_ADDRESS = getTestServiceAddress();

function getRunIdOffset(runId: string, modulo: number): number {
    const normalized = runId.replace(/[^0-9a-z]/gi, '');
    const value = Number.parseInt(normalized.slice(-6) || '0', 36);
    return Number.isInteger(value) ? value % modulo : 0;
}

function getContentValueProxyPort(runId: string): number {
    const envPort = Number(process.env.CONTENT_VALUE_TEST_PROXY_PORT);
    if (Number.isInteger(envPort) && envPort > 0) {
        return envPort;
    }

    return 18350 + getRunIdOffset(runId, 500);
}

function getPromptAttackProxyPort(runId: string): number {
    const envPort = Number(process.env.PROMPT_ATTACK_TEST_PROXY_PORT);
    if (Number.isInteger(envPort) && envPort > 0) {
        return envPort;
    }

    return 18850 + getRunIdOffset(runId, 500);
}

function getKnowledgeBaseProxyPort(runId: string): number {
    const envPort = Number(process.env.KNOWLEDGE_BASE_TEST_PROXY_PORT);
    if (Number.isInteger(envPort) && envPort > 0) {
        return envPort;
    }

    return 19350 + getRunIdOffset(runId, 500);
}

function getDataMaskingProxyPort(runId: string): number {
    const envPort = Number(process.env.DATA_MASKING_TEST_PROXY_PORT);
    if (Number.isInteger(envPort) && envPort > 0) {
        return envPort;
    }

    return 20350 + getRunIdOffset(runId, 500);
}

/** 05 策略模板测试代理端口（19850-20349），支持通过环境变量覆盖 */
function getStrategyTemplateProxyPort(runId: string): number {
    const envPort = Number(process.env.STRATEGY_TEMPLATE_TEST_PROXY_PORT);
    if (Number.isInteger(envPort) && envPort > 0) {
        return envPort;
    }

    return 19850 + getRunIdOffset(runId, 500);
}

/** 02 LLM 应用测试主/辅助大模型应用代理端口（17350-17849），支持环境变量覆盖 */
function getLLMAppProxyPort(runId: string): number {
    const envPort = Number(process.env.LLM_APP_TEST_PROXY_PORT);
    if (Number.isInteger(envPort) && envPort > 0) {
        return envPort;
    }

    return 17350 + getRunIdOffset(runId, 500);
}

/** 02 LLM 应用测试主/辅助大模型代理端口（17850-18349），支持环境变量覆盖 */
function getLLMModelProxyPort(runId: string): number {
    const envPort = Number(process.env.LLM_MODEL_TEST_PROXY_PORT);
    if (Number.isInteger(envPort) && envPort > 0) {
        return envPort;
    }

    return 17850 + getRunIdOffset(runId, 500);
}

/** 生成本次运行唯一标识 */
export function createLLMAppRunId(): string {
    return `${Date.now()}`;
}

/** 地址类字段：协议 / IP / 端口 */
export type LLMAppAddressMock = {
    protocol: 'HTTP' | 'HTTPS';
    host: string;
    port: number;
};

/** 添加大模型应用 — 基础设置 */
export type LLMAppBasicFormMock = {
    /** 大模型应用名称 */
    appName: string;
    /** 应用开发平台（下拉展示名，如 Dify） */
    appPlatformName: string;
    /** 代理地址 */
    proxy: LLMAppAddressMock;
    /** 源站地址 */
    target: LLMAppAddressMock;
    /** 负载均衡策略 */
    balance: '轮询' | 'ip hash';
    /** WebSocket 是否开启 */
    websocketEnable: boolean;
};

/** 添加大模型应用 — 高级设置 */
export type LLMAppAdvancedFormMock = {
    host: string;
};

export type AddLLMAppFormMock = {
    basic: LLMAppBasicFormMock;
    advanced: LLMAppAdvancedFormMock;
};

/** 编辑大模型应用 — 需指定编辑前应用名以定位卡片 */
export type EditLLMAppFormMock = AddLLMAppFormMock & {
    sourceAppName: string;
};

/** 删除大模型应用 — 按应用名定位卡片 */
export type DeleteLLMAppMock = {
    appName: string;
};

/** 添加大模型 — 基础设置 */
export type LLMModelBasicFormMock = {
    /** 大模型名称 */
    modelName: string;
    /** 模型供应商/模型组合键，页面字段为 providerModelKey，如 OLLAMA/deepseek-r1:7b */
    providerModelKey: string;
    /** 代理地址 */
    proxy: LLMAppAddressMock;
    /** 源站地址 */
    target: LLMAppAddressMock;
    /** 负载均衡策略 */
    balance: '轮询' | 'ip hash';
    /** WebSocket 是否开启 */
    websocketEnable: boolean;
};

export type AddLLMModelFormMock = {
    basic: LLMModelBasicFormMock;
};

/** 编辑大模型 — 需指定编辑前模型名以定位列表行 */
export type EditLLMModelFormMock = AddLLMModelFormMock & {
    sourceModelName: string;
};

/** 删除大模型 — 按模型名定位列表行 */
export type DeleteLLMModelMock = {
    modelName: string;
};

/** 角色详情页 — 跳转后需校验及 CRUD 的 mock 数据 */
export type LLMAppRoleDetailMock = {
    /** 列表页卡片上的应用名，用于点击「角色」入口 */
    appName: string;
    activeTab: string;
    roleColumns: readonly string[];
    addRole: {
        roleName: string;
        roleDesc: string;
    };
    editRole: {
        sourceRoleName: string;
        roleName: string;
    };
    deleteRole: {
        roleName: string;
    };
};

/** 接口详情页 — 跳转后需校验的展示内容 */
export type LLMAppInterfaceDetailMock = {
    /** 列表页卡片上的应用名，用于点击「接口」入口 */
    appName: string;
    activeTab: string;
    interfaceColumns: readonly string[];
};

/** 知识库详情页 — 跳转后需校验的展示内容 */
export type LLMAppKnowledgeBaseDetailMock = {
    /** 列表页卡片上的应用名，用于点击「知识库」入口 */
    appName: string;
    /** 页面标题面包屑片段，如 LLM应用 / 大模型应用详情 */
    pageTitleParts: readonly [string, string];
    proxyAddress: string;
    targetAddress: string;
    protection: string;
    platform: string;
    activeTab: string;
    knowledgeBaseColumns: readonly string[];
};

const formatAddressUrl = (address: LLMAppAddressMock) =>
    `${address.protocol.toLowerCase()}://${address.host}:${address.port}/`;

export function createContentValueLLMAppMock(
    runId: string,
    appName: string
): AddLLMAppFormMock {
    return {
        basic: {
            appName,
            appPlatformName: 'Dify',
            proxy: {
                protocol: 'HTTP',
                host: PROXY_HOST,
                port: getContentValueProxyPort(runId),
            },
            target: TARGET_ADDRESS,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    };
}

export function createPromptAttackLLMAppMock(
    runId: string,
    appName: string
): AddLLMAppFormMock {
    return {
        basic: {
            appName,
            appPlatformName: 'Dify',
            proxy: {
                protocol: 'HTTP',
                host: PROXY_HOST,
                port: getPromptAttackProxyPort(runId),
            },
            target: TARGET_ADDRESS,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    };
}

export function createKnowledgeBaseLLMAppMock(
    runId: string,
    appName: string
): AddLLMAppFormMock {
    return {
        basic: {
            appName,
            appPlatformName: 'Dify',
            proxy: {
                protocol: 'HTTP',
                host: PROXY_HOST,
                port: getKnowledgeBaseProxyPort(runId),
            },
            target: TARGET_ADDRESS,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    };
}

export function createDataMaskingLLMAppMock(
    runId: string,
    appName: string
): AddLLMAppFormMock {
    return {
        basic: {
            appName,
            appPlatformName: 'Dify',
            proxy: {
                protocol: 'HTTP',
                host: PROXY_HOST,
                port: getDataMaskingProxyPort(runId),
            },
            target: TARGET_ADDRESS,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    };
}

/** 05 策略模板测试主应用代理端口 */
const STRATEGY_TEMPLATE_MAIN_PROXY_PORT = 18093;

/** 05 策略模板测试辅助应用代理端口 */
const STRATEGY_TEMPLATE_SECONDARY_PROXY_PORT = 18094;

/** 05 策略模板测试主应用名称 */
export function getStrategyTemplateMainAppName(runId: string): string {
    return `e2e_st_app_main_${runId}`;
}

/** 05 策略模板测试辅助应用名称 */
export function getStrategyTemplateSecondaryAppName(runId: string): string {
    return `e2e_st_app_sec_${runId}`;
}

/** 创建 05 策略模板测试专用的大模型应用 mock */
export function createStrategyTemplateLLMAppMock(
    runId: string,
    appName: string
): AddLLMAppFormMock {
    const port = appName.includes('_sec_')
        ? STRATEGY_TEMPLATE_SECONDARY_PROXY_PORT
        : STRATEGY_TEMPLATE_MAIN_PROXY_PORT;
    return {
        basic: {
            appName,
            appPlatformName: 'Dify',
            proxy: {
                protocol: 'HTTP',
                host: PROXY_HOST,
                port,
            },
            target: TARGET_ADDRESS,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    };
}

// ==================== 02 LLM 应用独立套件专用临时资源 ====================

/** 02 当前运行唯一标识，默认在模块加载时生成 */
const LLM_APP_RUN_ID = createLLMAppRunId();

/** 获取 02 当前运行标识 */
export function getLLMAppRunId(): string {
    return LLM_APP_RUN_ID;
}

/** 02 主临时策略模板名称 */
export function getLLMAppMainTemplateName(runId: string = LLM_APP_RUN_ID): string {
    return `e2e_llm_template_main_${runId}`;
}

/** 02 辅助临时策略模板名称（用于换绑场景） */
export function getLLMAppSecondaryTemplateName(runId: string = LLM_APP_RUN_ID): string {
    return `e2e_llm_template_sec_${runId}`;
}

/** 02 主临时大模型应用名称 */
export function getLLMAppMainAppName(runId: string = LLM_APP_RUN_ID): string {
    return `e2e_llm_app_main_${runId}`;
}

/** 02 辅助临时大模型应用名称 */
export function getLLMAppSecondaryAppName(runId: string = LLM_APP_RUN_ID): string {
    return `e2e_llm_app_sec_${runId}`;
}

/** 02 主临时大模型名称 */
export function getLLMModelMainName(runId: string = LLM_APP_RUN_ID): string {
    return `e2e_llm_model_main_${runId}`;
}

/** 02 辅助临时大模型名称 */
export function getLLMModelSecondaryName(runId: string = LLM_APP_RUN_ID): string {
    return `e2e_llm_model_sec_${runId}`;
}

/** 02 当前运行专属角色名称 */
export function getLLMAppRoleName(runId: string = LLM_APP_RUN_ID): string {
    return `e2e_llm_role_${runId}`;
}

/** 02 大模型应用默认源站地址 */
export function getLLMAppDefaultTargetAddress(): LLMAppAddressMock {
    return { ...TARGET_ADDRESS };
}

/** 02 大模型应用默认代理地址 */
export function getLLMAppDefaultProxyAddress(runId: string = LLM_APP_RUN_ID): LLMAppAddressMock {
    return {
        protocol: 'HTTP',
        host: PROXY_HOST,
        port: getLLMAppProxyPort(runId),
    };
}

/** 02 大模型默认代理地址 */
export function getLLMModelDefaultProxyAddress(runId: string = LLM_APP_RUN_ID): LLMAppAddressMock {
    return {
        protocol: 'HTTP',
        host: PROXY_HOST,
        port: getLLMModelProxyPort(runId),
    };
}

/** 创建 02 大模型应用 mock */
export function createLLMAppMock(
    runId: string,
    appName: string,
    options?: {
        proxy?: LLMAppAddressMock;
        target?: LLMAppAddressMock;
        protocol?: 'HTTP' | 'HTTPS';
    }
): AddLLMAppFormMock {
    const proxy = options?.proxy ?? getLLMAppDefaultProxyAddress(runId);
    const target = options?.target ?? getLLMAppDefaultTargetAddress();
    return {
        basic: {
            appName,
            appPlatformName: 'Dify',
            proxy: options?.protocol
                ? { ...proxy, protocol: options.protocol }
                : proxy,
            target: options?.protocol
                ? { ...target, protocol: options.protocol }
                : target,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    };
}

/** 创建 02 大模型 mock */
export function createLLMModelMock(
    runId: string,
    modelName: string,
    options?: {
        proxy?: LLMAppAddressMock;
        target?: LLMAppAddressMock;
        protocol?: 'HTTP' | 'HTTPS';
    }
): AddLLMModelFormMock {
    const proxy = options?.proxy ?? getLLMModelDefaultProxyAddress(runId);
    const target = options?.target ?? getLLMAppDefaultTargetAddress();
    return {
        basic: {
            modelName,
            providerModelKey: 'OLLAMA/deepseek-r1:7b',
            proxy: options?.protocol
                ? { ...proxy, protocol: options.protocol }
                : proxy,
            target: options?.protocol
                ? { ...target, protocol: options.protocol }
                : target,
            balance: '轮询',
            websocketEnable: true,
        },
    };
}

/** 04 QA 测试固定应用名 */
export const QA_TEST_APP_NAME = 'dd_web_auto_app_server';

/** 04 QA 临时策略模板名称 */
export function getQATestTemplateName(runId: string = LLM_APP_RUN_ID): string {
    return `e2e_qa_template_${runId}`;
}

/** 04 QA 临时策略模板描述 */
export function getQATestTemplateDesc(runId: string = LLM_APP_RUN_ID): string {
    return `问答测试自动化临时策略模板 ${runId}`;
}

/** 创建 04 QA 测试用大模型应用 mock */
export function createQATestLLMAppMock(
    runId: string = LLM_APP_RUN_ID,
    appName: string = QA_TEST_APP_NAME
): AddLLMAppFormMock {
    return {
        basic: {
            appName,
            appPlatformName: 'Dify',
            proxy: {
                protocol: 'HTTP',
                host: PROXY_HOST,
                // 04 使用固定端口，避免与 02 端口池冲突
                port: 18090,
            },
            target: TARGET_ADDRESS,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    };
}

/**
 * LLM 应用相关 E2E 表单 mock 数据。
 * 新增场景时在对应 key 下追加，避免与用例逻辑耦合。
 *
 * @deprecated 旧 `addApp` / `addApp_1` / `editApp` / `deleteApp` 等固定名称 mock
 * 为早期共享资源链路遗留，新用例请使用 `createLLMAppMock` / `createLLMModelMock` /
 * `createQATestLLMAppMock` 等工厂函数，并通过 runId 隔离临时资源。
 */
export const llmApplicationFormMocks = {
    addApp: {
        basic: {
            appName: 'dd_web_auto_app_server',
            appPlatformName: 'Dify',
            proxy: { protocol: 'HTTP', host: PROXY_HOST, port: 18090 },
            target: TARGET_ADDRESS,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    },
    addApp_1: {
        basic: {
            appName: 'dd_web_auto_app_server_1',
            appPlatformName: 'Dify',
            proxy: { protocol: 'HTTP', host: PROXY_HOST, port: 18091 },
            target: TARGET_ADDRESS,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    },
    editApp: {
        sourceAppName: 'dd_web_auto_app_server_1',
        basic: {
            appName: 'dd_web_auto_app_server_111',
            appPlatformName: 'Dify',
            proxy: { protocol: 'HTTP', host: PROXY_HOST, port: 18092 },
            target: TARGET_ADDRESS,
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    },
    deleteApp: {
        appName: 'dd_web_auto_app_server_111',
    },
    role: {
        appName: 'dd_web_auto_app_server',
        activeTab: '角色',
        roleColumns: ['角色名称', '角色描述', '关联账号', '操作'],
        addRole: {
            roleName: 'role_dd_web_auto',
            roleDesc: '钉钉自动测试创建',
        },
        editRole: {
            sourceRoleName: 'role_dd_web_auto',
            roleName: 'dd_web_auto_role',
        },
        deleteRole: {
            roleName: 'dd_web_auto_role',
        },
    },
    interface: {
        appName: 'dd_web_auto_app_server',
        activeTab: '接口',
        interfaceColumns: [
            '接口名称',
            '接口URL',
            '业务类型',
            '认证方式',
            '运行状态',
            '今日访问量',
            '发现时间',
            '操作',
        ],
    },
    knowledgeBase: {
        appName: 'dd_web_auto_app_server',
        pageTitleParts: ['LLM应用', '大模型应用详情'],
        proxyAddress: formatAddressUrl({
            protocol: 'HTTP',
            host: PROXY_HOST,
            port: 18090,
        }),
        targetAddress: formatAddressUrl(TARGET_ADDRESS),
        protection: '启用',
        platform: 'Dify',
        activeTab: '知识库',
        knowledgeBaseColumns: [
            '知识库名称',
            '知识库描述',
            '文档数量',
            '字符数',
            '角色权限',
            '操作',
        ],
    },
} as const satisfies Record<
    string,
    | AddLLMAppFormMock
    | EditLLMAppFormMock
    | DeleteLLMAppMock
    | LLMAppKnowledgeBaseDetailMock
    | LLMAppInterfaceDetailMock
    | LLMAppRoleDetailMock
>;

/** 02 大模型应用表单校验与冲突样本 */
export function getLLMAppFormBoundaryMocks(runId: string = LLM_APP_RUN_ID) {
    const mainAppName = getLLMAppMainAppName(runId);
    return {
        /** 与主临时大模型应用同名，用于重复名称校验 */
        duplicateAppName: mainAppName,
        /** 非法源站地址（缺少协议与端口，页面应校验失败） */
        invalidTargetAddress: {
            protocol: 'HTTP' as const,
            host: 'not-a-valid-host',
            port: 99999,
        },
        /** 非法代理地址 */
        invalidProxyAddress: {
            protocol: 'HTTP' as const,
            host: 'not-a-valid-host',
            port: 99999,
        },
        /** 与主应用代理端口冲突 */
        conflictingProxyAddress: getLLMAppDefaultProxyAddress(runId),
    };
}

/** 02 大模型表单校验与冲突样本 */
export function getLLMModelFormBoundaryMocks(runId: string = LLM_APP_RUN_ID) {
    const mainModelName = getLLMModelMainName(runId);
    return {
        /** 与主临时大模型同名，用于重复名称校验 */
        duplicateModelName: mainModelName,
        /** 非法源站地址 */
        invalidTargetAddress: {
            protocol: 'HTTP' as const,
            host: 'not-a-valid-host',
            port: 99999,
        },
        /** 非法代理地址 */
        invalidProxyAddress: {
            protocol: 'HTTP' as const,
            host: 'not-a-valid-host',
            port: 99999,
        },
        /** 与主大模型代理端口冲突 */
        conflictingProxyAddress: getLLMModelDefaultProxyAddress(runId),
    };
}

/** 02 详情页通用展示数据 */
export function getLLMAppDetailExpectations(
    appName: string = getLLMAppMainAppName()
): LLMAppKnowledgeBaseDetailMock {
    const appMock = createLLMAppMock(LLM_APP_RUN_ID, appName);
    return {
        appName,
        pageTitleParts: ['LLM应用', '大模型应用详情'],
        proxyAddress: formatAddressUrl(appMock.basic.proxy),
        targetAddress: formatAddressUrl(appMock.basic.target),
        protection: '启用',
        platform: 'Dify',
        activeTab: '知识库',
        knowledgeBaseColumns: [
            '知识库名称',
            '知识库描述',
            '文档数量',
            '字符数',
            '角色权限',
            '操作',
        ],
    };
}

/** 02 接口详情页展示数据 */
export function getLLMAppInterfaceDetailExpectations(
    appName: string = getLLMAppMainAppName()
): LLMAppInterfaceDetailMock {
    return {
        appName,
        activeTab: '接口',
        interfaceColumns: [
            '接口名称',
            '接口URL',
            '业务类型',
            '认证方式',
            '运行状态',
            '今日访问量',
            '发现时间',
            '操作',
        ],
    };
}

/** 02 角色详情页展示数据 */
export function getLLMAppRoleDetailExpectations(
    appName: string = getLLMAppMainAppName(),
    runId: string = LLM_APP_RUN_ID
): LLMAppRoleDetailMock {
    const roleName = getLLMAppRoleName(runId);
    return {
        appName,
        activeTab: '角色',
        roleColumns: ['角色名称', '角色描述', '关联账号', '操作'],
        addRole: {
            roleName,
            roleDesc: `自动化测试创建角色 ${runId}`,
        },
        editRole: {
            sourceRoleName: roleName,
            roleName: `${roleName}_u`,
        },
        deleteRole: {
            roleName: `${roleName}_u`,
        },
    };
}
