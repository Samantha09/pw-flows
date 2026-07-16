/**
 * RouteCoder 节点：根据当前测试计划生成 route/spec TypeScript 源文件。
 * 产物写入输出根目录下的 maf/routes/agent-generated/，供人工 review 后再提交。
 * 支持通过 outputRoot 把生成文件放到 demo 目录，同时保持对真实 ops/page 的相对导入正确。
 */
import * as path from 'path';
import type { RunnableConfig } from '@langchain/core/runnables';
import { z } from 'zod';
import type { LLMProvider } from '../llm/provider';
import type { AgentState, GeneratedFile } from '../state';
import { writeGeneratedFile } from '../utils/file-writer';
import { buildRouteCoderPrompt, extractJson } from '../utils/prompts';
import { AgentLogger } from '../utils/logger';

const generatedCodeSchema = z.object({
    routeCode: z.string(),
    specCode: z.string(),
});

/** 已注册 ops 名称到源码文件根相对路径的映射（不带扩展名） */
const OP_SOURCE_MAP: Record<string, string> = {
    login: 'maf/modules/_shared/auth',
    ensureLoggedIn: 'maf/modules/_shared/auth',

    addApp: 'maf/modules/application/app.ops',
    ensureAppForTemplate: 'maf/modules/application/app.ops',
    deleteAppIfExists: 'maf/modules/application/app.ops',
    setAppProtectionEnabled: 'maf/modules/application/app.ops',
    appCardExists: 'maf/modules/application/app.ops',

    addTemplate: 'maf/modules/strategy-template/template.ops',
    bindAppToTemplate: 'maf/modules/strategy-template/template.ops',
    setTemplateEnabled: 'maf/modules/strategy-template/template.ops',

    addBasicAccessControlRule: 'maf/modules/access-control/access-control.ops',
    setBasicAccessControlRuleEnabled: 'maf/modules/access-control/access-control.ops',
    setBasicAccessControlRuleAlarm: 'maf/modules/access-control/access-control.ops',
    deleteBasicAccessControlRule: 'maf/modules/access-control/access-control.ops',
    addNetworkTrafficRule: 'maf/modules/access-control/access-control.ops',
    setNetworkTrafficRuleEnabled: 'maf/modules/access-control/access-control.ops',
    setNetworkTrafficRuleAlarm: 'maf/modules/access-control/access-control.ops',
    deleteNetworkTrafficRule: 'maf/modules/access-control/access-control.ops',

    enableBasicProtectionRisks: 'maf/modules/strategy-template/basic-protection.ops',

    sendProxyRequest: 'maf/modules/traffic/traffic.ops',
    sendProxyHostRequest: 'maf/modules/traffic/traffic.ops',
    sendBrowserPageRequest: 'maf/modules/traffic/traffic.ops',
    sendAttackLabTraffic: 'maf/modules/traffic/traffic.ops',
    sendAccessRateTest: 'maf/modules/traffic/traffic.ops',
    sendDifyChatTraffic: 'maf/modules/traffic/traffic.ops',
    discoverAppInterfaces: 'maf/modules/traffic/traffic.ops',
};

function toKebabCase(text: string): string {
    return text
        .replace(/([a-z])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

function routeNameFromGoal(goal: string): string {
    return (
        'run' +
        goal
            .split(/[-\s]+/)
            .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
            .join('')
            .replace(/[^a-zA-Z0-9]/g, '') +
        'Route'
    );
}

/** 计算从 fromFile 到 targetFile 的相对导入路径（POSIX 风格，不带 ./ 前缀） */
function importPathFor(fromFile: string, targetFile: string): string {
    const fromDir = path.posix.dirname(fromFile);
    const relative = path.posix.relative(fromDir, targetFile);
    // 移除可能的 ./ 前缀，确保生成的导入干净
    return relative.replace(/^\.\//, '');
}

export async function routeCoderNode(state: AgentState, config?: RunnableConfig): Promise<Partial<AgentState>> {
    const llm = config?.configurable?.llm as LLMProvider | undefined;
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger();
    if (!llm) {
        throw new Error('未在 RunnableConfig.configurable 中提供 llm');
    }
    if (!state.currentPlan) {
        throw new Error('currentPlan 为空，无法生成 route');
    }

    logger.log(`RouteCoder：根据测试计划生成 route/spec`);
    const outputRoot = (config?.configurable?.outputRoot as string | undefined) ?? process.cwd();
    const routeName = routeNameFromGoal(state.goal);
    const baseFileName = toKebabCase(state.goal) || 'generated';

    const routeFilePath = `maf/routes/agent-generated/${baseFileName}.route.ts`;
    const specFilePath = `maf/routes/agent-generated/${baseFileName}.spec.ts`;

    const resources = {
        pages: state.availablePages.map((p) => ({
            className: p.className,
            importPath: importPathFor(routeFilePath, p.filePath),
        })),
        ops: Object.entries(OP_SOURCE_MAP).map(([name, sourcePath]) => ({
            name,
            importPath: importPathFor(routeFilePath, sourcePath),
        })),
    };

    const prompt = buildRouteCoderPrompt(state, routeName, resources);
    const raw = await llm.chat([{ role: 'user', content: prompt }], { maxTokens: 8192 });
    const parsed = extractJson<unknown>(raw);
    const code = generatedCodeSchema.parse(parsed);

    const routeFile: GeneratedFile = {
        filePath: routeFilePath,
        content: code.routeCode,
    };
    const specFile: GeneratedFile = {
        filePath: specFilePath,
        content: code.specCode,
    };

    const routeFullPath = writeGeneratedFile(routeFile, { root: outputRoot });
    const specFullPath = writeGeneratedFile(specFile, { root: outputRoot });
    logger.log(`RouteCoder：已写入 ${routeFullPath}`);
    logger.log(`RouteCoder：已写入 ${specFullPath}`);

    return {
        generatedRoutes: [...state.generatedRoutes, routeFile],
        generatedSpecs: [...state.generatedSpecs, specFile],
    };
}

export { routeNameFromGoal };
