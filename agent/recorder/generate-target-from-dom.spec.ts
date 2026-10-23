/**
 * 从 DOM 快照自动生成 target 配置文件（agent/recorder/targets/<pageSlug>.json）。
 * 这样 target 配置与 data mock 一样，都是从 raw 产物自动生成的，不需要手工维护。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test } from '../../fixtures';
import { loadDotEnv } from '../utils/env';
import { HumanMessage } from '@langchain/core/messages';
import { createChatModel } from '../llm/chat-model';
import { extractJson } from '../utils/prompts';
import { buildTargetPrompt } from '../prompt/recorder/target.prompt';
import { loadMinimalTargetFromEnv, menuPathText } from './target-config';
import type { DomInfo } from '../utils/dom-extractor';

// buildTargetPrompt 已迁移到 agent/prompt/recorder/target.prompt.ts

test('从 DOM 快照生成 target 配置', async () => {
    test.setTimeout(300_000);

    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const llm = createChatModel(undefined, 4096);
    const minimal = loadMinimalTargetFromEnv();
    const { cfg, paths } = minimal;

    const domPath = fs.existsSync(paths.rawManualDom) ? paths.rawManualDom : paths.rawAutoDom;
    const scriptPath = fs.existsSync(paths.rawManualRec) ? paths.rawManualRec : paths.rawAutoRec;
    if (!fs.existsSync(domPath) || !fs.existsSync(scriptPath)) {
        throw new Error('请先运行 manual-record-page.spec.ts 或 explore-page.spec.ts 生成 raw 录制产物');
    }

    const dom = JSON.parse(fs.readFileSync(domPath, 'utf-8')) as DomInfo;
    const recordedScript = fs.readFileSync(scriptPath, 'utf-8');

    console.log('开始从 DOM 生成 target 配置，页面：', menuPathText(cfg));
    const prompt = buildTargetPrompt(dom, recordedScript, minimal);
    const rawJson = String((await llm.invoke([new HumanMessage(prompt)])).text);
    const targetCfg = extractJson<Record<string, unknown>>(rawJson);

    const targetsDir = path.resolve(__dirname, 'targets');
    fs.mkdirSync(targetsDir, { recursive: true });
    const targetPath = path.join(targetsDir, `${cfg.pageSlug}.json`);
    fs.writeFileSync(targetPath, JSON.stringify(targetCfg, null, 2) + '\n');

    console.log('已生成 target 配置：', targetPath);
});
