/**
 * 领域状态唯一类型定义（A2 退役后，B1 收尾）。
 * 包含用户目标、登录环境、站点地图、可用资源、生成产物、测试计划等。
 *
 * 定位说明：本文件只有类型，不含任何通道（Annotation）语义——
 * 图通道定义的唯一家在 agent/chat/state.ts（ChatStateAnnotation），
 * 本文件的 AgentState 由 ChatRunner 以闭包持有，经 DOMAIN_STATE_KEYS 与图通道缝合。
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

export interface TestFailure {
    /** 失败用例标题或编译错误摘要 */
    title: string;
    /** 错误信息 / 断言差异 */
    message: string;
    /** 源码位置 file:line（可选） */
    location?: string;
    /** 失败截图路径（可选） */
    screenshotPath?: string;
}

export interface TestResult {
    success: boolean;
    /** 阶段：compile = 写盘后预检失败（未跑 playwright）；runtime = 真实跑测 */
    stage: 'compile' | 'runtime';
    stdout: string;
    stderr: string;
    exitCode: number;
    /** 结构化失败项，供 Debugger 消费 */
    failures: TestFailure[];
    /** 本次执行的 spec 相对路径 */
    specPath: string;
    durationMs: number;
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

/** 扇出分支的失败隔离条目：记录哪个页面的哪一步出错，不回喂 pendingFixes（spec §6.2）。 */
export interface AgentError {
    url: string;
    message: string;
}

export interface AgentState {
    goal: string;
    env: LoginEnv;
    /** 自修复轮次：仅 Debugger 递增；上限 maxIterations（默认 3）。语义变更（原 = Supervisor 跳数） */
    iteration: number;
    maxIterations: number;
    /** 拓扑跳数：Supervisor 每次执行 +1；防探索期死循环 */
    hopCount: number;
    /** 跳数上限（默认 25） */
    maxHops: number;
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
    /** 扇出分支失败清单（reducer = concat，只增不减） */
    errors?: AgentError[];
    /**
     * 会话级目标站点（spec 2026-10-20 session-target-url §3.1）：
     * 对话输入 URL / /target 命令 / 工具 args.url 三个入口写入；
     * 浏览器连接与探索节点的导航依据，替代配置里的 baseUrl。
     */
    targetUrl?: string;
}
