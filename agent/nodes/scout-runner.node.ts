/**
 * ScoutRunner 节点：为当前目标页面列表生成并执行批量侦察脚本，
 * 把结构化 DOM JSON 写入 outputRoot/scout/，供 PageMiner 生成 page entity。
 */
import * as fs from 'fs';
import * as path from 'path';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { LLMProvider } from '../llm/provider';
import type { AgentState } from '../state';
import { AgentLogger } from '../utils/logger';
import { generateScoutRunnerScript, keyFromTarget } from '../scout/generate-scout-runner';
import { execFileSync } from 'child_process';

function relevanceScore(goal: string, page: { title: string; url: string }): number {
    const g = goal.toLowerCase();
    const title = page.title.toLowerCase();
    const url = page.url.toLowerCase();
    if (title.includes(g) || url.includes(g)) return 100;
    const keywords = g.split(/\s+/).filter((s) => s.length >= 2);
    let score = 0;
    for (const kw of keywords) {
        if (title.includes(kw)) score += 10;
        if (url.includes(kw)) score += 5;
    }
    return score;
}

export async function scoutRunnerNode(
    state: AgentState,
    config?: RunnableConfig
): Promise<Partial<AgentState>> {
    const outputRoot = (config?.configurable?.outputRoot as string | undefined) ?? process.cwd();
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger(outputRoot);
    const projectRoot = process.cwd();

    // 只侦察与目标相关且尚未生成 page entity 的页面，避免一次跑全站。
    const candidates = state.sitemap
        .filter((p) => !p.hasPageEntity)
        .sort((a, b) => relevanceScore(state.goal, b) - relevanceScore(state.goal, a))
        .slice(0, 10);

    if (candidates.length === 0) {
        logger.log('ScoutRunner：没有需要侦察的页面');
        return { scoutRun: true };
    }

    const scoutDir = path.resolve(outputRoot, 'scout');
    fs.mkdirSync(scoutDir, { recursive: true });

    const script = generateScoutRunnerScript({
        baseUrl: state.env.baseUrl,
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
