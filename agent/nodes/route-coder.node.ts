/**
 * RouteCoder 节点：根据当前测试计划生成 route/spec TypeScript 源文件。
 * 产物写入输出根目录下的 routeOutputDir，供人工 review 后再提交。
 * 支持通过 outputRoot 把生成文件放到 demo 目录，同时保持对真实 ops/page 的相对导入正确。
 */
import * as path from 'path';
import type { RunnableConfig } from '@langchain/core/runnables';
import { HumanMessage } from '@langchain/core/messages';
import { z } from 'zod';
import type { AgentState, GeneratedFile } from '../state';
import { writeGeneratedFile } from '../utils/file-writer';
import { buildRouteCoderPrompt } from '../prompt/nodes/route-coder.prompt';
import { extractJson } from '../utils/prompts';
import { AgentLogger } from '../utils/logger';
import { loadAgentConfig, getConfigValue, type AgentConfig } from '../config/agent-config';
import { resolveNodeModel } from '../llm/chat-model';

const generatedCodeSchema = z.object({
    routeCode: z.string(),
    specCode: z.string(),
});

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

/** 从配置构建 ops 资源列表，用于生成 route 代码。 */
function buildOpsResources(config: AgentConfig, routeFilePath: string): { name: string; importPath: string }[] {
    const opsCatalog = config.opsCatalog ?? [];
    const resources: { name: string; importPath: string }[] = [];
    const seen = new Set<string>();
    for (const entry of opsCatalog) {
        for (const fn of entry.functions) {
            if (seen.has(fn)) continue;
            seen.add(fn);
            resources.push({
                name: fn,
                importPath: importPathFor(routeFilePath, entry.modulePath),
            });
        }
    }
    return resources;
}

export async function routeCoderNode(state: AgentState, config?: RunnableConfig): Promise<Partial<AgentState>> {
    const model = resolveNodeModel(config, 8192);
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger();
    if (!state.currentPlan) {
        throw new Error('currentPlan 为空，无法生成 route');
    }

    logger.log(`RouteCoder：根据测试计划生成 route/spec`);
    const outputRoot = (config?.configurable?.outputRoot as string | undefined) ?? process.cwd();
    const routeName = routeNameFromGoal(state.goal);
    const baseFileName = toKebabCase(state.goal) || 'generated';

    const agentConfig = loadAgentConfig(outputRoot);
    const routeOutputDir = getConfigValue(agentConfig, 'routeOutputDir');

    const routeFilePath = `${routeOutputDir}/${baseFileName}.route.ts`;
    const specFilePath = `${routeOutputDir}/${baseFileName}.spec.ts`;

    const resources = {
        pages: state.availablePages.map((p) => ({
            className: p.className,
            importPath: importPathFor(routeFilePath, p.filePath),
        })),
        ops: buildOpsResources(agentConfig, routeFilePath),
    };

    const isRepair = state.pendingFixes.length > 0;

    const prompt = buildRouteCoderPrompt(
        state,
        routeName,
        resources,
        isRepair ? buildRepairContext(state) : undefined
    );
    const message = await model.invoke([new HumanMessage(prompt)]);
    const raw = String(message.text);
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

    // 修复轮：整文件重生成应【替换】末项，避免生成列表无限增长
    const replaceLast = <T>(list: T[], item: T): T[] =>
        isRepair && list.length > 0 ? [...list.slice(0, -1), item] : [...list, item];

    return {
        generatedRoutes: replaceLast(state.generatedRoutes, routeFile),
        generatedSpecs: replaceLast(state.generatedSpecs, specFile),
    };
}

/** 组装修复轮上下文：失败阶段/失败项 + 本轮待修项。 */
function buildRepairContext(state: AgentState): string {
    const last = state.testResults[state.testResults.length - 1];
    const failures = last?.failures ?? [];
    return `这是第 ${state.iteration} 轮修复。上一次跑测【失败】（阶段：${last?.stage ?? 'unknown'}）。
失败项：
${failures.map((f) => `- [${f.title}] ${f.message}${f.location ? ` @ ${f.location}` : ''}`).join('\n') || '（无结构化失败项）'}

本轮待修项（请据此整文件重生成）：
${state.pendingFixes.map((f) => `- [${f.type}] ${f.filePath}: ${f.description}｜建议：${f.suggestedPatch}`).join('\n')}`;
}

export { routeNameFromGoal };
