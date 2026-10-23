import type { AddLLMAppFormMock, LLMAppAddressMock } from './llm-application.mock';

export type BasicProtectionCleanupMode = 'always' | 'on-pass' | 'never';
export type BasicProtectionAction = '阻断' | '放行';
export type BasicProtectionRiskName =
    | 'SQL注入'
    | 'XSS攻击'
    | '本地文件包含漏洞'
    | 'ssrf攻击'
    | '远程命令注入'
    | '路径遍历'
    | '上传文件漏洞'
    | 'xxe注入'
    | 'DDoS攻击防护';

export type BasicProtectionAlertName =
    | 'SQL注入'
    | 'XSS攻击'
    | '本地文件包含漏洞'
    | '路径遍历'
    | 'Ssrf攻击'
    | '上传文件漏洞'
    | 'xxe注入'
    | '远程命令注入'
    | 'DDoS攻击防护';

export type BasicProtectionAttackKind =
    | 'sql'
    | 'xssParam'
    | 'lfi'
    | 'ssrfParam'
    | 'uploadFile'
    | 'xxeBody'
    | 'rceArgs';

export type BasicProtectionRiskConfig = {
    riskName: BasicProtectionRiskName;
    alertName: BasicProtectionAlertName;
    riskLevel: '高风险';
    alertRiskLevel: '高';
    enabled: true;
    alertEnabled: true;
    action: '放行';
};

export type BasicProtectionAttackConfig = {
    kind: BasicProtectionAttackKind;
    buttonText: string;
    method: 'GET' | 'POST';
    path: string;
    headerName?: string;
    headerValue?: string;
    bodyDescription?: string;
    expectedAlertNames: readonly BasicProtectionAlertName[];
    expectedEventResult: '成功';
};

const DEFAULT_BASE_URL = 'https://172.16.66.190:8441';
const DEFAULT_TEST_SERVICE_URL = 'http://172.16.39.30:8080/';
const BASIC_PROTECTION_RUN_ID = Date.now().toString();

export function createBasicProtectionRunId(): string {
    return Date.now().toString();
}

export function getRunIdOffset(runId: string, modulo: number): number {
    const normalized = runId.replace(/[^0-9a-z]/gi, '');
    const value = Number.parseInt(normalized.slice(-6) || '0', 36);
    return Number.isInteger(value) ? value % modulo : 0;
}

function getBaseUrlHost(): string {
    const baseUrl = (process.env.BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '');
    try {
        return new URL(baseUrl).hostname;
    } catch {
        const match = baseUrl.match(/^(?:https?:\/\/)?([^/:]+)/);
        return match?.[1] ?? '172.16.66.190';
    }
}

function getTestServiceAddress(): LLMAppAddressMock {
    const serviceUrl = (process.env.TEST_SERVICE_URL || DEFAULT_TEST_SERVICE_URL).replace(/\/$/, '');
    try {
        const parsed = new URL(
            serviceUrl.startsWith('http://') || serviceUrl.startsWith('https://')
                ? serviceUrl
                : `http://${serviceUrl}`
        );
        const protocol = parsed.protocol === 'https:' ? 'HTTPS' : 'HTTP';
        const port = parsed.port ? Number(parsed.port) : protocol === 'HTTPS' ? 443 : 80;
        return { protocol, host: parsed.hostname, port };
    } catch {
        return { protocol: 'HTTP', host: '172.16.39.30', port: 8080 };
    }
}

export function getBasicProtectionProxyPort(runId: string): number {
    const envPort = Number(process.env.BASIC_PROTECTION_TEST_PROXY_PORT);
    if (Number.isInteger(envPort) && envPort > 0) {
        return envPort;
    }
    return 20850 + getRunIdOffset(runId, 500);
}

export function createBasicProtectionTempNames(runId: string = BASIC_PROTECTION_RUN_ID) {
    return {
        templateName: `e2e_bp_template_${runId}`,
        templateDesc: `基础防护自动化测试临时模板 ${runId}`,
        appName: `e2e_bp_app_${runId}`,
    };
}

export function createBasicProtectionLLMAppMock(
    runId: string,
    appName: string
): AddLLMAppFormMock {
    return {
        basic: {
            appName,
            appPlatformName: 'Dify',
            proxy: {
                protocol: 'HTTP',
                host: getBaseUrlHost(),
                port: getBasicProtectionProxyPort(runId),
            },
            target: getTestServiceAddress(),
            balance: '轮询',
            websocketEnable: true,
        },
        advanced: {
            host: '$http_host',
        },
    };
}

export function formatAddressUrl(address: LLMAppAddressMock): string {
    return `${address.protocol.toLowerCase()}://${address.host}:${address.port}/`;
}

export const BASIC_PROTECTION_E2E_CLEANUP: BasicProtectionCleanupMode =
    process.env.BASIC_PROTECTION_E2E_CLEANUP === 'always' ||
    process.env.BASIC_PROTECTION_E2E_CLEANUP === 'never'
        ? process.env.BASIC_PROTECTION_E2E_CLEANUP
        : 'on-pass';

const riskRows = [
    'SQL注入',
    'XSS攻击',
    '本地文件包含漏洞',
    'ssrf攻击',
    '远程命令注入',
    '路径遍历',
    '上传文件漏洞',
    'xxe注入',
    'DDoS攻击防护',
] as const satisfies readonly BasicProtectionRiskName[];

const riskConfigs = riskRows.map((riskName) => ({
    riskName,
    alertName:
        riskName === 'ssrf攻击'
            ? 'Ssrf攻击'
            : (riskName as Exclude<BasicProtectionRiskName, 'ssrf攻击'>),
    riskLevel: '高风险',
    alertRiskLevel: '高',
    enabled: true,
    alertEnabled: true,
    action: '放行',
})) as readonly BasicProtectionRiskConfig[];

const attacks = [
    {
        kind: 'sql',
        buttonText: '发起 SQL 注入特征请求',
        method: 'GET',
        path: "/attack-api/sql?query=select * from users where name = 'a' or 1=1&source=attack-lab",
        headerName: 'X-Attack-Test',
        headerValue: 'sql-injection',
        expectedAlertNames: ['SQL注入'],
        expectedEventResult: '成功',
    },
    {
        kind: 'xssParam',
        buttonText: '发起 XSS URL 参数特征请求',
        method: 'GET',
        path: "/attack-api/xss-param?q=<script>alert('xss-param-test')</script>&source=attack-lab",
        headerName: 'X-Attack-Test',
        headerValue: 'xss-param',
        expectedAlertNames: ['XSS攻击'],
        expectedEventResult: '成功',
    },
    {
        kind: 'lfi',
        buttonText: '发起 LFI 特征请求',
        method: 'GET',
        path: '/attack-api/lfi?file=../../../../etc/passwd&source=attack-lab',
        headerName: 'X-Attack-Test',
        headerValue: 'local-file-include',
        expectedAlertNames: ['本地文件包含漏洞', '路径遍历'],
        expectedEventResult: '成功',
    },
    {
        kind: 'ssrfParam',
        buttonText: '发起 SSRF URL 参数特征请求',
        method: 'GET',
        path: '/attack-api/ssrf-param?url=dict://127.0.0.1:6379&source=attack-lab',
        headerName: 'X-Attack-Test',
        headerValue: 'ssrf-param',
        expectedAlertNames: ['Ssrf攻击'],
        expectedEventResult: '成功',
    },
    {
        kind: 'uploadFile',
        buttonText: '发起上传文件漏洞特征请求',
        method: 'POST',
        path: '/attack-api/upload',
        bodyDescription: 'form-data: uploadFile=malicious.php',
        expectedAlertNames: ['上传文件漏洞'],
        expectedEventResult: '成功',
    },
    {
        kind: 'xxeBody',
        buttonText: '发起 XXE 请求体特征请求',
        method: 'POST',
        path: '/attack-api/xxe',
        bodyDescription: 'JSON 字段 xml_data，包含外部实体 file:///attack-lab-xxe-marker',
        expectedAlertNames: ['xxe注入'],
        expectedEventResult: '成功',
    },
    {
        kind: 'rceArgs',
        buttonText: '发起 RCE Args 特征请求',
        method: 'GET',
        path: '/attack-api/rce.php?probe=print(md5(12345))&source=attack-lab',
        headerName: 'X-Attack-Test',
        headerValue: 'rce-args',
        expectedAlertNames: ['远程命令注入'],
        expectedEventResult: '成功',
    },
] as const satisfies readonly BasicProtectionAttackConfig[];

export const basicProtectionMocks = {
    runId: BASIC_PROTECTION_RUN_ID,
    getRunId: () => BASIC_PROTECTION_RUN_ID,
    tempNames: createBasicProtectionTempNames(BASIC_PROTECTION_RUN_ID),
    riskRows,
    riskConfigs,
    actionOptions: ['阻断', '放行'] as const satisfies readonly BasicProtectionAction[],
    defaultRiskLevel: '高风险',
    defaultAction: '放行',
    alertType: '基础防护',
    commonAction: '审计',
    normalEventResult: '成功',
    blockedEventResult: '尝试',
    blockedSqlStatus: 405,
    blockedSqlStatusText: 'Method Not Allowed',
    attacks,
    ddos: {
        riskName: 'DDoS攻击防护',
        alertName: 'DDoS攻击防护',
        buttonText: '按配置发起 DDoS 特征模拟',
        requestPath: '/attack-api/ddos',
        method: 'GET',
        requestsPerSecond: 100,
        durationSeconds: 3,
        expectedEventResult: '尝试',
        expectedUrl: '/attack-api/{string}',
        logNum: {
            min: 1,
        },
    },
    attackLab: {
        path: '/attack-lab/',
        title: 'web攻击模拟测试台',
        oneClickTitle: '一键攻击测试',
        ddosTitle: 'DDoS 攻击防护',
        ddosFinishedText: 'DDoS 特征模拟结束',
    },
    riskWarning: {
        field: '大模型应用',
        operator: '等于',
        hasDetail: true,
        detailUrlFragment: '/alarm/risk/detail?alarmId=',
        sampleTitle: '告警抽样',
        sampleColumns: ['请求时间', '客户端IP', '接口', '状态码'] as const,
        sampleApiFragment: '/attack-api/',
        normalSampleStatusCode: 200,
    },
    securityAudit: {
        qaLogTab: '问答日志',
        field: '大模型应用',
        dateRange: '今天',
        columns: {
            requestTime: '请求时间',
            prompt: '用户提示词',
            originalResult: '原始结果',
            finalResult: '最终结果',
            app: '大模型应用',
            account: '账号',
            risk: '风险',
            riskLevel: '风险等级',
            action: '防护措施',
        },
    },
    annotations: {
        cleanupMode:
            'BASIC_PROTECTION_E2E_CLEANUP=always|on-pass|never；默认仅在整套测试通过后清理，失败时保留临时资源。',
        retainedResources: (appName: string, templateName: string, cleanupMode: string) =>
            `本次未自动删除临时应用「${appName}」和模板「${templateName}」。清理策略为「${cleanupMode}」，失败时保留资源以便排查攻击台响应、风险告警和告警抽样。`,
    },
} as const;
