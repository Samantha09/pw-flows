import type { Page } from '@playwright/test';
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
    config: PageMinerConfig
): Promise<Partial<AgentState>> {
    const target = state.sitemap.find((p) => !p.hasPageEntity);
    if (!target) {
        return {};
    }

    await config.page.goto(target.url);
    await config.page.waitForLoadState('networkidle').catch(() => undefined);
    const dom = await extractDomInfo(config.page);
    const prompt = buildPageMinerPrompt(dom);
    const rawCode = await config.llm.chat([{ role: 'user', content: prompt }], { maxTokens: 4096 });

    const className = toKebabCase(target.title)
        .split('-')
        .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
        .join('') + 'Page';
    const fileName = `${toKebabCase(target.title)}.page.ts`;
    const filePath = `maf/modules/agent-generated/pages/${fileName}`;
    const content = formatPageClass(rawCode, className);
    const generatedFile: GeneratedFile = { filePath, content };

    writeGeneratedFile(generatedFile, { root: config.outputRoot });

    const updatedSitemap = state.sitemap.map((p) =>
        p.url === target.url ? { ...p, hasPageEntity: true } : p
    );

    return {
        sitemap: updatedSitemap,
        generatedPages: [...state.generatedPages, generatedFile],
    };
}
