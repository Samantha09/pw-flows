/**
 * PageMiner 节点：打开第一个未知页面，提取 DOM，调用 LLM 生成 TypeScript page entity。
 * 生成的文件写入 outputRoot 下的 maf/modules/agent-generated/pages/。
 */
import type { Page } from '@playwright/test';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { LLMProvider } from '../llm/provider';
import type { AgentState, GeneratedFile } from '../state';
import { extractDomInfo } from '../utils/dom-extractor';
import { writeGeneratedFile } from '../utils/file-writer';
import { buildPageMinerPrompt } from '../utils/prompts';

function toKebabCase(text: string): string {
    return text
        .replace(/([a-z])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

function extractCodeBlock(text: string): string {
    const match = text.match(/```(?:typescript|ts)?\n([\s\S]*?)\n```/);
    return match ? match[1].trim() : text.trim();
}

function formatPageClass(code: string, className: string): string {
    const body = extractCodeBlock(code);
    if (body.includes("from '@playwright/test'")) {
        return body;
    }
    return `import { expect, type Page, type Locator } from '@playwright/test';\n\n${body}`;
}

export interface PageMinerConfig {
    page: Page;
    llm: LLMProvider;
    outputRoot?: string;
}

export async function pageMinerNode(
    state: AgentState,
    config?: RunnableConfig
): Promise<Partial<AgentState>> {
    const page = config?.configurable?.page as Page | undefined;
    const llm = config?.configurable?.llm as LLMProvider | undefined;
    const outputRoot = config?.configurable?.outputRoot as string | undefined;
    if (!page || !llm) throw new Error('page and llm must be provided in RunnableConfig.configurable');

    const target = state.sitemap.find((p) => !p.hasPageEntity);
    if (!target) {
        return {};
    }

    await page.goto(target.url);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const dom = await extractDomInfo(page);
    const prompt = buildPageMinerPrompt(dom);
    const rawCode = await llm.chat([{ role: 'user', content: prompt }], { maxTokens: 4096 });

    const className = toKebabCase(target.title)
        .split('-')
        .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
        .join('') + 'Page';
    const fileName = `${toKebabCase(target.title)}.page.ts`;
    const filePath = `maf/modules/agent-generated/pages/${fileName}`;
    const content = formatPageClass(rawCode, className);
    const generatedFile: GeneratedFile = { filePath, content };

    writeGeneratedFile(generatedFile, { root: outputRoot });

    const updatedSitemap = state.sitemap.map((p) =>
        p.url === target.url ? { ...p, hasPageEntity: true } : p
    );

    return {
        sitemap: updatedSitemap,
        generatedPages: [...state.generatedPages, generatedFile],
    };
}
