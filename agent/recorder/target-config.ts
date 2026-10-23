/**
 * 录制目标配置：把与业务相关的菜单路径、页面 slug、Tab 结构等放到 JSON 配置中，
 * 让 recorder 脚本保持通用。通过 AGENT_TARGET 选择要录制/生成的目标。
 */
import * as fs from 'fs';
import * as path from 'path';

export interface RecorderTargetConfig {
    /** 页面标题，例如「风险告警」 */
    pageTitle: string;
    /** 完整菜单路径，最后一级是页面菜单，前面是父菜单，例如 ['实时防护', '风险告警'] */
    menuPath: string[];
    /** 业务目录 slug，例如 'realtime-protection' */
    featureSlug: string;
    /** 页面 slug，例如 'risk-warning' */
    pageSlug: string;
    /** Tab 结构（可选） */
    tabs?: {
        top?: string[];
        inner?: string[];
    };
    /** 检索/表单相关提示（可选） */
    search?: Record<string, unknown>;
    /** 页面主要动作列表（可选，用于 route/config 生成） */
    actions?: string[];
    /** 额外提示文本，例如 Tab 层级说明、注意事项（可选） */
    notes?: string;
    /** 探索目标自定义描述（可选，覆盖默认） */
    goal?: string;
}

export interface ArtifactPaths {
    rawDir: string;
    entityDir: string;
    configDir: string;
    routesDir: string;
    rawManualRec: string;
    rawManualDom: string;
    rawAutoRec: string;
    rawAutoDom: string;
    entityFile: string;
    entitySpecFile: string;
    configFile: string;
    routeFile: string;
    routeSpecFile: string;
}

/** 把 kebab-case 或 snake_case 转为 PascalCase。 */
export function toPascalCase(slug: string): string {
    return slug
        .split(/[-_]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');
}

/** 根据 target 配置生成 page entity 类名。 */
export function entityClassName(cfg: RecorderTargetConfig): string {
    return `${toPascalCase(cfg.featureSlug)}${toPascalCase(cfg.pageSlug)}Page`;
}

/** 根据 target 配置生成 route 函数名。 */
export function routeFunctionName(cfg: RecorderTargetConfig): string {
    return `run${toPascalCase(cfg.featureSlug)}${toPascalCase(cfg.pageSlug)}Route`;
}

/** 菜单项文本（最后一级）。 */
export function menuTitle(cfg: RecorderTargetConfig): string {
    return cfg.menuPath[cfg.menuPath.length - 1];
}

/** 父菜单文本数组（除最后一级）。 */
export function menuParents(cfg: RecorderTargetConfig): string[] {
    return cfg.menuPath.slice(0, -1);
}

/** 菜单路径展示文本，例如「实时防护 → 风险告警」。 */
export function menuPathText(cfg: RecorderTargetConfig): string {
    return cfg.menuPath.join(' → ');
}

/** 推导所有产物路径。 */
export function artifactPaths(cfg: RecorderTargetConfig, demoRoot: string): ArtifactPaths {
    const rawDir = path.join(demoRoot, 'raw', cfg.featureSlug);
    const entityDir = path.join(demoRoot, 'modules', cfg.featureSlug);
    const configDir = path.join(demoRoot, 'config', cfg.featureSlug);
    const routesDir = path.join(demoRoot, 'routes', cfg.featureSlug);

    return {
        rawDir,
        entityDir,
        configDir,
        routesDir,
        rawManualRec: path.join(rawDir, `${cfg.pageSlug}.manual.rec.ts`),
        rawManualDom: path.join(rawDir, `${cfg.pageSlug}.manual.dom.json`),
        rawAutoRec: path.join(rawDir, `${cfg.pageSlug}.rec.ts`),
        rawAutoDom: path.join(rawDir, `${cfg.pageSlug}.dom.json`),
        entityFile: path.join(entityDir, cfg.pageSlug, `${cfg.pageSlug}.page.ts`),
        entitySpecFile: path.join(entityDir, cfg.pageSlug, `${cfg.pageSlug}.spec.ts`),
        configFile: path.join(configDir, `${cfg.pageSlug}.config.json`),
        routeFile: path.join(routesDir, `${cfg.pageSlug}.route.ts`),
        routeSpecFile: path.join(routesDir, `${cfg.pageSlug}.spec.ts`),
    };
}

/** 校验 target 配置必填字段。 */
function validateTargetConfig(name: string, raw: unknown): RecorderTargetConfig {
    if (!raw || typeof raw !== 'object') {
        throw new Error(`目标配置 ${name}.json 必须是 JSON 对象`);
    }
    const cfg = raw as Record<string, unknown>;
    const missing: string[] = [];
    for (const key of ['pageTitle', 'menuPath', 'featureSlug', 'pageSlug'] as const) {
        if (!cfg[key]) missing.push(key);
    }
    if (missing.length > 0) {
        throw new Error(`目标配置 ${name}.json 缺少必填字段：${missing.join(', ')}`);
    }
    if (!Array.isArray(cfg.menuPath) || cfg.menuPath.length === 0) {
        throw new Error(`目标配置 ${name}.json 的 menuPath 必须是非空字符串数组`);
    }
    if (cfg.menuPath.some((item) => typeof item !== 'string' || !item.trim())) {
        throw new Error(`目标配置 ${name}.json 的 menuPath 元素必须是非空字符串`);
    }
    return cfg as unknown as RecorderTargetConfig;
}

/** recorder 运行产物根目录（隐藏运行时目录，已 gitignore；2026-10-23 从 agent/recorder/targets 迁出，保持代码树只含代码） */
const RUNTIME_ROOT = path.resolve(__dirname, '../../.agent-output/recorder');

/** 列出 .agent-output/recorder/targets/ 下所有可用 target 名称。 */
export function listTargets(): string[] {
    const targetsDir = path.resolve(RUNTIME_ROOT, 'targets');
    if (!fs.existsSync(targetsDir)) return [];
    return fs
        .readdirSync(targetsDir)
        .filter((file) => file.endsWith('.json'))
        .map((file) => file.replace(/\.json$/, ''));
}

export interface LoadedTarget {
    cfg: RecorderTargetConfig;
    paths: ArtifactPaths;
    entityClassName: string;
    routeFunctionName: string;
    demoRoot: string;
}

/** 根据 AGENT_TARGET 加载 target 配置。 */
export function loadTargetConfig(): LoadedTarget {
    const target = process.env.AGENT_TARGET;
    if (!target) {
        const available = listTargets().join(', ') || '（无）';
        throw new Error(`未设置 AGENT_TARGET，可用目标：${available}`);
    }

    const targetPath = path.resolve(RUNTIME_ROOT, 'targets', `${target}.json`);
    if (!fs.existsSync(targetPath)) {
        const available = listTargets().join(', ') || '（无）';
        throw new Error(`目标配置不存在：${targetPath}，可用目标：${available}`);
    }

    const raw = JSON.parse(fs.readFileSync(targetPath, 'utf-8'));
    const cfg = validateTargetConfig(target, raw);
    const demoRoot = path.resolve(
        process.cwd(),
        process.env.AGENT_DEMO_ROOT ?? '.agent-output/demo'
    );

    return {
        cfg,
        paths: artifactPaths(cfg, demoRoot),
        entityClassName: entityClassName(cfg),
        routeFunctionName: routeFunctionName(cfg),
        demoRoot,
    };
}

/** 尝试加载 target 配置，未设置 AGENT_TARGET 时返回 null。 */
export function tryLoadTargetConfig(): LoadedTarget | null {
    try {
        return loadTargetConfig();
    } catch {
        return null;
    }
}

/** 从环境变量读取最小录制配置（用于手动录制，无需 targets JSON）。 */
export function loadMinimalTargetFromEnv(): LoadedTarget {
    const menuPathText = process.env.AGENT_MENU_PATH;
    const featureSlug = process.env.AGENT_FEATURE_SLUG;
    const pageSlug = process.env.AGENT_PAGE_SLUG;
    const pageTitle = process.env.AGENT_PAGE_TITLE;

    const missing: string[] = [];
    if (!menuPathText) missing.push('AGENT_MENU_PATH');
    if (!featureSlug) missing.push('AGENT_FEATURE_SLUG');
    if (!pageSlug) missing.push('AGENT_PAGE_SLUG');
    if (missing.length > 0) {
        throw new Error(`手动录制缺少必填环境变量：${missing.join(', ')}`);
    }

    const menuPath = menuPathText!
        .split(/[>,，,]/)
        .map((item) => item.trim())
        .filter(Boolean);
    if (menuPath.length === 0) {
        throw new Error('AGENT_MENU_PATH 格式错误，应使用逗号或 > 分隔菜单层级');
    }

    const cfg: RecorderTargetConfig = {
        pageTitle: pageTitle ?? menuPath[menuPath.length - 1],
        menuPath,
        featureSlug: featureSlug!,
        pageSlug: pageSlug!,
    };

    const demoRoot = path.resolve(
        process.cwd(),
        process.env.AGENT_DEMO_ROOT ?? '.agent-output/demo'
    );

    return {
        cfg,
        paths: artifactPaths(cfg, demoRoot),
        entityClassName: entityClassName(cfg),
        routeFunctionName: routeFunctionName(cfg),
        demoRoot,
    };
}
