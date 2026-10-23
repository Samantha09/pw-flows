import * as fs from 'fs';
import * as path from 'path';

/**
 * 已知 page entity 目录项。
 */
export interface PageCatalogEntry {
    name: string;
    className: string;
    filePath: string;
    urlPattern: string;
}

/**
 * 已知可复用 ops 模块目录项。
 */
export interface OpsCatalogEntry {
    /** ops 模块的 import 路径，相对 demoRoot */
    modulePath: string;
    /** 该模块中可被 route 复用的函数名列表 */
    functions: string[];
}

/**
 * Agent 业务配置。
 * 所有字段均为可选，未配置时使用通用 Ant Design 默认值。
 */
export interface AgentConfig {
    /** demo 项目根目录，相对 cwd */
    demoRoot?: string;

    /** 全局侧边栏/导航选择器 */
    globalNavSelector?: string;

    /** 菜单 fallback 选择器列表（按优先级） */
    menuFallbackSelectors?: string[];

    /** 页面内容区选择器 */
    contentSelector?: string;

    /** 加载 spinner 选择器 */
    spinnerSelector?: string;

    /** DOM 提取时优先作为上下文容器的 class 列表 */
    contextClasses?: string[];

    /** 页面标题栏 class 列表 */
    titleBarClasses?: string[];

    /** 搜索输入框所在上下文 class 列表 */
    searchInputContextClasses?: string[];

    /** 抽屉容器选择器 */
    drawerSelectors?: string[];

    /** 遮罩层选择器 */
    maskSelectors?: string[];

    /** Tab 栏选择器 */
    tabBarSelectors?: string[];

    /** route/spec 生成输出目录，相对 demoRoot */
    routeOutputDir?: string;

    /** 已知 page entity 目录 */
    pageCatalog?: PageCatalogEntry[];

    /** 已知可复用 ops 目录 */
    opsCatalog?: OpsCatalogEntry[];
}

/**
 * 生成 agent.config.json 时的可选参数。
 */
export interface GenerateConfigOptions {
    /** 是否登录并访问页面以观察 CSS 类 */
    observe?: boolean;
    /** 登录用户名 */
    username?: string;
    /** 登录密码 */
    password?: string;
    /** 目标应用 base URL */
    baseUrl?: string;
}

/** 通用 Ant Design 默认值。 */
const DEFAULT_SELECTORS: Required<
    Pick<
        AgentConfig,
        | 'globalNavSelector'
        | 'menuFallbackSelectors'
        | 'contentSelector'
        | 'spinnerSelector'
        | 'contextClasses'
        | 'titleBarClasses'
        | 'searchInputContextClasses'
        | 'drawerSelectors'
        | 'maskSelectors'
        | 'tabBarSelectors'
        | 'routeOutputDir'
    >
> = {
    globalNavSelector: '.ant-layout-sider',
    menuFallbackSelectors: ['.ant-layout-sider [role="menuitem"]', '.ant-menu-item'],
    contentSelector: '.ant-layout-content, .ant-pro-page-container, main, [role="main"]',
    spinnerSelector: '.ant-spin-spinning',
    contextClasses: ['.ant-layout-content', '.ant-pro-page-container'],
    titleBarClasses: ['.ant-page-header-heading', '.page-title'],
    searchInputContextClasses: ['.ant-input-search'],
    drawerSelectors: ['.ant-drawer'],
    maskSelectors: ['.ant-drawer-mask', '.ant-modal-mask'],
    tabBarSelectors: ['.ant-tabs-bar', '.ant-tabs-nav'],
    routeOutputDir: 'routes/agent-generated',
};

/** 校验并转换原始配置。 */
function validateAgentConfig(raw: unknown): AgentConfig {
    if (!raw || typeof raw !== 'object') {
        return {};
    }
    const cfg = raw as Record<string, unknown>;
    const config: AgentConfig = {};

    if (cfg.demoRoot !== undefined) {
        if (typeof cfg.demoRoot !== 'string') {
            throw new Error('agent.config.json 中的 demoRoot 必须是字符串');
        }
        config.demoRoot = cfg.demoRoot;
    }

    if (cfg.globalNavSelector !== undefined) {
        config.globalNavSelector = expectString(cfg.globalNavSelector, 'globalNavSelector');
    }

    if (cfg.menuFallbackSelectors !== undefined) {
        config.menuFallbackSelectors = expectStringArray(cfg.menuFallbackSelectors, 'menuFallbackSelectors');
    }

    if (cfg.contentSelector !== undefined) {
        config.contentSelector = expectString(cfg.contentSelector, 'contentSelector');
    }

    if (cfg.spinnerSelector !== undefined) {
        config.spinnerSelector = expectString(cfg.spinnerSelector, 'spinnerSelector');
    }

    if (cfg.contextClasses !== undefined) {
        config.contextClasses = expectStringArray(cfg.contextClasses, 'contextClasses');
    }

    if (cfg.titleBarClasses !== undefined) {
        config.titleBarClasses = expectStringArray(cfg.titleBarClasses, 'titleBarClasses');
    }

    if (cfg.searchInputContextClasses !== undefined) {
        config.searchInputContextClasses = expectStringArray(cfg.searchInputContextClasses, 'searchInputContextClasses');
    }

    if (cfg.drawerSelectors !== undefined) {
        config.drawerSelectors = expectStringArray(cfg.drawerSelectors, 'drawerSelectors');
    }

    if (cfg.maskSelectors !== undefined) {
        config.maskSelectors = expectStringArray(cfg.maskSelectors, 'maskSelectors');
    }

    if (cfg.tabBarSelectors !== undefined) {
        config.tabBarSelectors = expectStringArray(cfg.tabBarSelectors, 'tabBarSelectors');
    }

    if (cfg.routeOutputDir !== undefined) {
        config.routeOutputDir = expectString(cfg.routeOutputDir, 'routeOutputDir');
    }

    if (cfg.pageCatalog !== undefined) {
        config.pageCatalog = expectPageCatalog(cfg.pageCatalog);
    }

    if (cfg.opsCatalog !== undefined) {
        config.opsCatalog = expectOpsCatalog(cfg.opsCatalog);
    }

    return config;
}

function expectString(value: unknown, field: string): string {
    if (typeof value !== 'string') {
        throw new Error(`agent.config.json 中的 ${field} 必须是字符串`);
    }
    return value;
}

function expectStringArray(value: unknown, field: string): string[] {
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
        throw new Error(`agent.config.json 中的 ${field} 必须是字符串数组`);
    }
    return value as string[];
}

function expectPageCatalog(value: unknown): PageCatalogEntry[] {
    if (!Array.isArray(value)) {
        throw new Error('agent.config.json 中的 pageCatalog 必须是数组');
    }
    return value.map((item, index) => {
        if (!item || typeof item !== 'object') {
            throw new Error(`agent.config.json 中的 pageCatalog[${index}] 必须是对象`);
        }
        const entry = item as Record<string, unknown>;
        return {
            name: expectString(entry.name, `pageCatalog[${index}].name`),
            className: expectString(entry.className, `pageCatalog[${index}].className`),
            filePath: expectString(entry.filePath, `pageCatalog[${index}].filePath`),
            urlPattern: expectString(entry.urlPattern, `pageCatalog[${index}].urlPattern`),
        };
    });
}

function expectOpsCatalog(value: unknown): OpsCatalogEntry[] {
    if (!Array.isArray(value)) {
        throw new Error('agent.config.json 中的 opsCatalog 必须是数组');
    }
    return value.map((item, index) => {
        if (!item || typeof item !== 'object') {
            throw new Error(`agent.config.json 中的 opsCatalog[${index}] 必须是对象`);
        }
        const entry = item as Record<string, unknown>;
        return {
            modulePath: expectString(entry.modulePath, `opsCatalog[${index}].modulePath`),
            functions: expectStringArray(entry.functions, `opsCatalog[${index}].functions`),
        };
    });
}

/**
 * 加载 Agent 配置。
 * 优先读取 AGENT_CONFIG_PATH 环境变量，否则读取 cwd 下的 agent.config.json。
 * 文件不存在时返回空配置。
 */
export function loadAgentConfig(cwd = process.cwd()): AgentConfig {
    const configPath = process.env.AGENT_CONFIG_PATH ?? path.join(cwd, 'agent.config.json');
    if (!fs.existsSync(configPath)) {
        return {};
    }
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    return validateAgentConfig(raw);
}

/**
 * 获取配置字段值，未配置时返回通用默认值。
 */
export function getConfigValue<K extends keyof typeof DEFAULT_SELECTORS>(
    config: AgentConfig,
    key: K
): (typeof DEFAULT_SELECTORS)[K] {
    return (config[key] as (typeof DEFAULT_SELECTORS)[K] | undefined) ?? DEFAULT_SELECTORS[key];
}

/** 递归遍历目录，返回匹配 pattern 的文件绝对路径列表。 */
function walkFiles(dir: string, pattern: RegExp): string[] {
    const results: string[] = [];
    if (!fs.existsSync(dir)) {
        return results;
    }
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...walkFiles(fullPath, pattern));
        } else if (entry.isFile() && pattern.test(entry.name)) {
            results.push(fullPath);
        }
    }
    return results;
}

/** 提取文件中的 export class 类名（只取第一个）。 */
function parseExportedClass(source: string): string | undefined {
    const match = source.match(/export\s+class\s+(\w+)/);
    return match?.[1];
}

/** 提取文件中所有 export async function 的函数名。 */
function parseExportedAsyncFunctions(source: string): string[] {
    const results: string[] = [];
    const regex = /export\s+async\s+function\s+(\w+)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(source)) !== null) {
        results.push(match[1]);
    }
    return results;
}

/** 任意文本转 kebab-case。 */
function toKebabCase(input: string): string {
    return input
        .replace(/([a-z])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

/** kebab-case 转 camelCase，用于生成 urlPattern。 */
function toCamelCase(input: string): string {
    return input.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
}

/** 由文件名推导 urlPattern，例如 risk-warning -> risk-warning|riskWarning。 */
function deriveUrlPattern(fileName: string): string {
    const kebab = toKebabCase(fileName);
    const camel = toCamelCase(kebab);
    if (kebab === camel) {
        return kebab;
    }
    return `${kebab}|${camel}`;
}

/** 生成 pageCatalog。 */
function generatePageCatalog(demoRoot: string): PageCatalogEntry[] {
    const modulesDir = path.join(demoRoot, 'modules');
    const files = walkFiles(modulesDir, /\.page\.ts$/);
    const catalog: PageCatalogEntry[] = [];

    for (const file of files) {
        const source = fs.readFileSync(file, 'utf-8');
        const className = parseExportedClass(source);
        if (!className) {
            continue;
        }
        const relativePath = path.relative(demoRoot, file).replace(/\\/g, '/');
        const baseName = path.basename(file, '.page.ts');
        catalog.push({
            name: toKebabCase(baseName),
            className,
            filePath: relativePath,
            urlPattern: deriveUrlPattern(baseName),
        });
    }

    return catalog;
}

/** 生成 opsCatalog。 */
function generateOpsCatalog(demoRoot: string): OpsCatalogEntry[] {
    const modulesDir = path.join(demoRoot, 'modules');
    const files = walkFiles(modulesDir, /\.ops\.ts$/);

    // 也支持 _shared/auth.ts 作为 ops 模块
    const authFile = path.join(modulesDir, '_shared', 'auth.ts');
    if (fs.existsSync(authFile)) {
        files.push(authFile);
    }

    const catalog: OpsCatalogEntry[] = [];
    for (const file of files) {
        const source = fs.readFileSync(file, 'utf-8');
        const functions = parseExportedAsyncFunctions(source);
        if (functions.length === 0) {
            continue;
        }
        const relativePath = path.relative(demoRoot, file).replace(/\\/g, '/').replace(/\.ts$/, '');
        catalog.push({
            modulePath: relativePath,
            functions,
        });
    }

    return catalog;
}

/**
 * 生成 Agent 配置对象。
 * 静态部分通过扫描 demoRoot 下的 .page.ts / .ops.ts / _shared/auth.ts 得到 catalogs。
 * CSS 选择器使用通用 Ant Design 默认值；observe 模式可进一步细化（后续实现）。
 */
export function generateAgentConfig(demoRoot: string, _options: GenerateConfigOptions = {}): AgentConfig {
    const resolvedRoot = path.resolve(demoRoot);
    if (!fs.existsSync(resolvedRoot)) {
        throw new Error(`demoRoot 不存在：${resolvedRoot}`);
    }

    const config: AgentConfig = {
        demoRoot: path.relative(process.cwd(), resolvedRoot).replace(/\\/g, '/') || '.',
        ...DEFAULT_SELECTORS,
        pageCatalog: generatePageCatalog(resolvedRoot),
        opsCatalog: generateOpsCatalog(resolvedRoot),
    };

    // TODO: observe 模式下登录应用并观察 DOM，细化 CSS 选择器。
    if (_options.observe) {
        // 占位：当前先输出通用默认值，后续通过 DOM 观察覆盖。
    }

    return config;
}

/**
 * 生成并写入 agent.config.json。
 */
export function writeAgentConfig(demoRoot: string, options: GenerateConfigOptions = {}): string {
    const config = generateAgentConfig(demoRoot, options);
    const outputPath = path.join(path.resolve(demoRoot), 'agent.config.json');
    fs.writeFileSync(outputPath, JSON.stringify(config, null, 2) + '\n', 'utf-8');
    return outputPath;
}

/**
 * 当缺少配置时给出的友好错误提示。
 */
export function missingConfigMessage(): string {
    return '未找到 agent.config.json。请先运行：npx tsx agent/cli.ts init --demo-root <demo-root>';
}
