/**
 * 从 raw 录制产物生成 page entity。
 * 读取上一步生成的 .dom.json 和 .rec.ts，调用 LLM 输出 TypeScript page entity。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test } from '../../fixtures';
import { loadDotEnv } from '../utils/env';
import { HumanMessage } from '@langchain/core/messages';
import { createChatModel } from '../llm/chat-model';
import { extractCodeBlock } from '../utils/prompts';
import { buildEntityPrompt } from '../prompt/recorder/entity.prompt';
import type { DomInfo } from '../utils/dom-extractor';
import { loadTargetConfig, menuTitle, menuParents, menuPathText } from './target-config';

// buildEntityPrompt 已迁移到 agent/prompt/recorder/entity.prompt.ts

test('从 raw 录制生成 page entity', async () => {
    test.setTimeout(300_000);

    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const llm = createChatModel(undefined, 8192);
    const target = loadTargetConfig();
    const { paths } = target;

    fs.mkdirSync(paths.entityDir, { recursive: true });

    const domPath = fs.existsSync(paths.rawManualDom) ? paths.rawManualDom : paths.rawAutoDom;
    const scriptPath = fs.existsSync(paths.rawManualRec) ? paths.rawManualRec : paths.rawAutoRec;
    if (!fs.existsSync(domPath) || !fs.existsSync(scriptPath)) {
        throw new Error('请先运行 manual-record-page.spec.ts 或 explore-page.spec.ts 生成 raw 录制产物');
    }

    const dom = JSON.parse(fs.readFileSync(domPath, 'utf-8')) as DomInfo;
    const recordedScript = fs.readFileSync(scriptPath, 'utf-8');

    console.log('开始生成 page entity，DOM 元素数：', dom.elements.length);
    const prompt = buildEntityPrompt(dom, recordedScript, target);
    const rawCode = String((await llm.invoke([new HumanMessage(prompt)])).text);
    const code = extractCodeBlock(rawCode);

    fs.writeFileSync(paths.entityFile, code);

    console.log('已生成 page entity：', paths.entityFile);
});
