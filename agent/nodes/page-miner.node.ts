/**
 * PageMiner 节点：打开第一个未知页面，提取 DOM，调用 LLM 生成 TypeScript page entity。
 * 优先使用 ScoutRunner 已生成的 .dom.json；不存在时回退到浏览器内实时探索。
 * 生成的文件按菜单层级写入 outputRoot 下的 agent-generated/pages/。
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage } from '@langchain/core/messages';
import type { AgentState, GeneratedFile, PageCatalogEntry } from '../state';
import type { DomInfo } from '../utils/dom-extractor';
import { extractDomInfo } from '../utils/dom-extractor';
import { clickMenuItemByText, waitForContentLoaded } from '../utils/menu';
import { extractDomWithTabs, clickTabByText } from '../utils/tab-explorer';
import { writeGeneratedFile } from '../utils/file-writer';
import { buildPageMinerPrompt } from '../prompt/nodes/page-miner.prompt';
import { AgentLogger } from '../utils/logger';
import { relevanceScore } from '../utils/relevance';
import { resolveNodeModel } from '../llm/chat-model';

function toKebabCase(text: string): string {
    return text
        .replace(/([a-z])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

function toPascalCase(text: string): string {
    const withSpaces = text
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[-_]+/g, ' ')
        .trim();
    return withSpaces
        .split(/\s+/)
        .map((s) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : ''))
        .join('');
}

function extractCodeBlock(text: string): string {
    const match = text.match(/```(?:typescript|ts)?\n([\s\S]*?)\n```/);
    return match ? match[1].trim() : text.trim();
}

function formatPageClass(code: string): string {
    const body = extractCodeBlock(code);
    if (body.includes("from '@playwright/test'")) {
        return body;
    }
    return `import { expect, type Page, type Locator } from '@playwright/test';\n\n${body}`;
}

function routeKeyFromUrl(url: string): string | undefined {
    try {
        const hash = new URL(url).hash;
        const match = hash.match(/#\/?([^/?#]+)$/);
        return match?.[1];
    } catch {
        return undefined;
    }
}

export interface PageMinerConfig {
    page: Page;
    llm: BaseChatModel;
    outputRoot?: string;
}

export async function pageMinerNode(
    state: AgentState,
    config?: RunnableConfig
): Promise<Partial<AgentState>> {
    const page = config?.configurable?.page as Page | undefined;
    const model = resolveNodeModel(config, 8192);
    const outputRoot = config?.configurable?.outputRoot as string | undefined;
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger();
    /** 扇出分支的目标页（Send 载荷透传，spec §4.3 约束①）；未给定时保持自选首个未知页。 */
    const targetParam = config?.configurable?.target as { url: string; title?: string } | undefined;
    /** 扇出模式：禁止浏览器回退、不写 pendingFixes（由 exploreAgent 的 finalize 统一收尾）。 */
    const fanOut = config?.configurable?.fanOut === true;
    if (!page) throw new Error('page must be provided in RunnableConfig.configurable');

    const target = targetParam
        ? state.sitemap.find((p) => p.url === targetParam.url)
        : state.sitemap
              .filter((p) => !p.hasPageEntity && relevanceScore(state.goal, p) > 0)
              .sort((a, b) => relevanceScore(state.goal, b) - relevanceScore(state.goal, a))[0];
    if (!target) {
        if (fanOut && targetParam) {
            return { errors: [{ url: targetParam.url, message: '目标页面不在 sitemap 中，已跳过' }] };
        }
        logger.log('PageMiner：没有未知页面需要生成');
        return {};
    }

    logger.log(`PageMiner：正在生成页面「${target.title}」(${target.url}) 的 page entity`);

    let dom: DomInfo;
    const scoutJsonPath = state.scoutData?.[target.url];
    if (scoutJsonPath && fs.existsSync(scoutJsonPath)) {
        logger.log(`PageMiner：使用 Scout JSON ${scoutJsonPath}`);
        dom = JSON.parse(fs.readFileSync(scoutJsonPath, 'utf-8')) as DomInfo;
    } else if (fanOut) {
        // 扇出分支必须先 scout 产出 JSON；并发下回退浏览器会抢共享 page（spec §4.3 约束②），宁可记 errors。
        return {
            errors: [{ url: target.url, message: '扇出分支缺少 scout JSON，已跳过（并发模式禁用浏览器回退）' }],
        };
    } else {
        // Tab 页需要先进入父页面，再点击对应 Tab。
        if (target.isTab && target.parentUrl && target.parentTitle) {
            logger.log(`PageMiner：${target.title} 是 ${target.parentTitle} 的 Tab，先进入父页面`);
            const parentClicked = await clickMenuItemByText(page, target.parentTitle, target.menuPath?.slice(0, -1));
            if (!parentClicked) {
                await page.goto(target.parentUrl);
                await page.waitForLoadState('networkidle').catch(() => undefined);
            }
            await waitForContentLoaded(page);
            const tabClicked = await clickTabByText(page, target.title);
            if (tabClicked) {
                logger.log(`PageMiner：已点击 Tab「${target.title}」`);
                await waitForContentLoaded(page);
            }
        } else {
            // 优先通过点击左侧/顶部菜单进入页面，很多 SPA 只有在点击菜单后才会渲染内容区。
            const clicked = await clickMenuItemByText(page, target.title, target.menuPath);
            if (clicked) {
                logger.log(`PageMiner：已点击菜单「${target.title}」，等待内容加载`);
                await waitForContentLoaded(page);
            } else {
                await page.goto(target.url);
                await page.waitForLoadState('networkidle').catch(() => undefined);
            }
        }
        dom = await extractDomWithTabs(page);
    }
    logger.log(`PageMiner：提取到 ${dom.elements.length} 个元素，${dom.tabs?.length ?? 0} 个 Tab 页`);
    const prompt = buildPageMinerPrompt(dom);
    const message = await model.invoke([new HumanMessage(prompt)]);
    const rawCode = String(message.text);

    const key = (routeKeyFromUrl(target.url) ?? toKebabCase(target.title)) || 'page';
    const menuKeys = target.menuKeys ?? [];
    const pathSegments = [...menuKeys, key];

    const className = pathSegments.map(toPascalCase).join('') + 'Page';
    const fileName = `${toKebabCase(pathSegments[pathSegments.length - 1])}.page.ts`;
    const dir = pathSegments.slice(0, -1).map(toKebabCase).join('/');
    const filePath = dir
        ? `agent-generated/pages/${dir}/${fileName}`
        : `agent-generated/pages/${fileName}`;

    const content = formatPageClass(rawCode);
    const generatedFile: GeneratedFile = { filePath, content };

    const fullPath = writeGeneratedFile(generatedFile, { root: outputRoot });
    logger.log(`PageMiner：已写入 ${fullPath}`);

    const updatedSitemap = state.sitemap.map((p) =>
        p.url === target.url ? { ...p, hasPageEntity: true } : p
    );

    const newCatalogEntry: PageCatalogEntry = {
        name: target.title,
        className,
        filePath,
        urlPattern: new RegExp(key.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')),
    };

    // 扇出分支不写 pendingFixes：由 exploreAgent 的 finalize 统一产出（spec §4.4），避免多分支并发写。
    if (fanOut) {
        return {
            sitemap: updatedSitemap,
            generatedPages: [...state.generatedPages, generatedFile],
            availablePages: [...state.availablePages, newCatalogEntry],
        };
    }

    const hadNewPage = state.pendingFixes.some((f) => f.type === 'newPage');
    let pendingFixes = state.pendingFixes.filter((f) => f.type !== 'newPage');
    if (hadNewPage && pendingFixes.length === 0) {
        // 续跑保障：补完页面后必须有待修项，否则 Supervisor 会直接 END，闭环断开
        pendingFixes = [
            {
                filePath: state.generatedRoutes[state.generatedRoutes.length - 1]?.filePath ?? '',
                type: 'step',
                description: `已补页面「${target.title}」，请重新生成 route 以引用新 page`,
                suggestedPatch: '重新生成 route/spec，引用新建的 page entity',
            },
        ];
    }

    return {
        sitemap: updatedSitemap,
        generatedPages: [...state.generatedPages, generatedFile],
        availablePages: [...state.availablePages, newCatalogEntry],
        pendingFixes,
    };
}
