/**
 * Agent 全局状态类型定义。
 * 包含用户目标、登录环境、站点地图、可用资源、生成产物、测试计划等。
 */
export interface LoginEnv {
    baseUrl: string;
    testServiceUrl: string;
    username: string;
    password: string;
    ignoreHttpsErrors: boolean;
}

export interface PageInfo {
    title: string;
    url: string;
    hasPageEntity: boolean;
    /** 页面所属菜单层级路径（中文展示名），用于按菜单组织生成的 page entity 目录 */
    menuPath?: string[];
    /** 页面所属菜单层级的英文标识，用于生成目录和类名 */
    menuKeys?: string[];
    /** 如果当前项是某个页面下的 Tab，记录父页面信息 */
    parentUrl?: string;
    parentTitle?: string;
    isTab?: boolean;
}

export interface PageCatalogEntry {
    name: string;
    className: string;
    filePath: string;
    urlPattern?: RegExp;
}

export interface OpInfo {
    name: string;
    description: string;
}

export interface GeneratedFile {
    filePath: string;
    content: string;
}

export interface TestResult {
    success: boolean;
    stdout: string;
    stderr: string;
    exitCode: number;
}

export interface PlanStep {
    actor: 'page' | 'ops' | 'assertion' | 'traffic';
    target: string;
    action: string;
    args: Record<string, unknown>;
    reason: string;
}

export interface TestPlan {
    steps: PlanStep[];
}

export interface PendingFix {
    filePath: string;
    type: 'selector' | 'wait' | 'step' | 'newPage' | 'config';
    description: string;
    suggestedPatch: string;
}

export interface AgentState {
    goal: string;
    env: LoginEnv;
    iteration: number;
    maxIterations: number;
    sitemap: PageInfo[];
    availablePages: PageCatalogEntry[];
    availableOps: OpInfo[];
    generatedPages: GeneratedFile[];
    generatedRoutes: GeneratedFile[];
    generatedSpecs: GeneratedFile[];
    testResults: TestResult[];
    currentPlan: TestPlan | null;
    pendingFixes: PendingFix[];
    finalReport: string;
    /** 是否已执行过 Scout 批量侦察 */
    scoutRun?: boolean;
    /** url -> dom.json 文件路径映射 */
    scoutData?: Record<string, string>;
}
