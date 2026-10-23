/**
 * ScoutRunner 节点：为当前目标页面列表生成并执行批量侦察脚本，
 * 把结构化 DOM JSON 写入 outputRoot/scout/，供 PageMiner 生成 page entity。
 */
import * as fs from 'fs';
import * as path from 'path';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { AgentState, PageInfo } from '../state';
import { AgentLogger } from '../utils/logger';
import { generateScoutRunnerScript, keyFromTarget } from '../scout/generate-scout-runner';
import { execFileSync } from 'child_process';
import { relevanceScore } from '../utils/relevance';

/**
 * 选取本次要侦察的页面。
 * target 给定时只侦察该页（扇出分支钉住自己的目标页，spec §4.3 约束①；已挖或无匹配返回空）；
 * 未给定时保持现行为：未生成实体的页面按相关度排序取前 10，避免一次跑全站。
 */
export function pickScoutTargets(state: AgentState, target?: { url: string }): PageInfo[] {
    if (target) {
        const page = state.sitemap.find((p) => p.url === target.url);
        return page && !page.hasPageEntity ? [page] : [];
    }
    return state.sitemap
        .filter((p) => !p.hasPageEntity)
        .sort((a, b) => relevanceScore(state.goal, b) - relevanceScore(state.goal, a))
        .slice(0, 10);
}

export async function scoutRunnerNode(
    state: AgentState,
    config?: RunnableConfig
): Promise<Partial<AgentState>> {
    const outputRoot = (config?.configurable?.outputRoot as string | undefined) ?? process.cwd();
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger(outputRoot);
    const projectRoot = process.cwd();
    const target = config?.configurable?.target as { url: string } | undefined;

    const candidates = pickScoutTargets(state, target);

    if (candidates.length === 0) {
        logger.log('ScoutRunner：没有需要侦察的页面');
        return { scoutRun: true };
    }

    const scoutDir = path.resolve(outputRoot, 'scout');
    fs.mkdirSync(scoutDir, { recursive: true });

    // 目标站点基准：会话级运行时状态优先（spec 2026-10-20 session-target-url §3.3），
    // 兼容旧链路回退 env.baseUrl
    const baseUrl = state.targetUrl ?? state.env.baseUrl;
    if (!baseUrl) {
        throw new Error('目标站点未设置：请先用 /target <url> 指定，或在对话中给出站点 URL');
    }

    const script = generateScoutRunnerScript({
        baseUrl,
        username: state.env.username,
        password: state.env.password,
        ignoreHttpsErrors: state.env.ignoreHttpsErrors,
        outputRoot,
        projectRoot,
        targets: candidates,
    });

    const runnerPath = path.join(scoutDir, 'run.ts');
    fs.writeFileSync(runnerPath, script, 'utf-8');
    logger.log(`ScoutRunner：已生成侦察脚本 ${runnerPath}`);

    // 执行侦察脚本
    try {
        execFileSync('npx', ['tsx', runnerPath], {
            cwd: projectRoot,
            stdio: 'pipe',
            env: { ...process.env, LOGIN_USERNAME: state.env.username, LOGIN_PASSWORD: state.env.password },
            timeout: 300_000,
        });
        logger.log('ScoutRunner：侦察脚本执行完成');
    } catch (err: any) {
        logger.log(`ScoutRunner：侦察脚本执行失败: ${err.message || err}`);
        // 继续：失败时让 PageMiner 走兜底逻辑
    }

    // 建立 url -> json 文件映射
    const scoutData: Record<string, string> = {};
    for (const target of candidates) {
        const key = keyFromTarget(target);
        const jsonPath = path.join(scoutDir, `${key}.dom.json`);
        if (fs.existsSync(jsonPath)) {
            scoutData[target.url] = jsonPath;
        }
    }

    return { scoutRun: true, scoutData };
}
