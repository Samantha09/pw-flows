/**
 * 从已生成的 page entity 生成可运行的 Playwright spec。
 * 这条 spec 用于冒烟测试「实时防护 → 风险告警」页面。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test } from '../../fixtures';
import { loadDotEnv } from '../utils/env';
import { HumanMessage } from '@langchain/core/messages';
import { createChatModel } from '../llm/chat-model';
import { extractCodeBlock } from '../utils/prompts';
import { buildSpecPrompt } from '../prompt/recorder/spec.prompt';
import { loadTargetConfig, menuPathText } from './target-config';

// buildSpecPrompt 已迁移到 agent/prompt/recorder/spec.prompt.ts

test('从 page entity 生成 spec', async () => {
    test.setTimeout(300_000);

    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const llm = createChatModel(undefined, 8192);
    const target = loadTargetConfig();
    const { paths, entityClassName } = target;

    fs.mkdirSync(paths.entityDir, { recursive: true });

    if (!fs.existsSync(paths.entityFile)) {
        throw new Error(`请先生成 ${paths.entityFile}`);
    }

    const pageEntityCode = fs.readFileSync(paths.entityFile, 'utf-8');
    const entityClassNameMatch = pageEntityCode.match(/export class (\w+)/);
    const finalClassName = entityClassNameMatch?.[1] ?? entityClassName;

    console.log('开始生成 spec，page entity 类名：', finalClassName);
    const prompt = buildSpecPrompt(pageEntityCode, target);
    const rawCode = String((await llm.invoke([new HumanMessage(prompt)])).text);
    const code = extractCodeBlock(rawCode);

    fs.writeFileSync(paths.entitySpecFile, code);

    console.log('已生成 spec：', paths.entitySpecFile);
});
