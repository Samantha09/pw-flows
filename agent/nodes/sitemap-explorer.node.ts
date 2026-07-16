/**
 * SitemapExplorer 节点：登录后探索应用页面，输出页面地图。
 * 先尝试提取显式 \`<a href>\` 链接；若为空，则调用 LLM 从 DOM 中识别导航菜单。
 * 根据已知 page entity 目录标记每个页面是否已有对应 entity。
 */
import type { Page } from '@playwright/test';
import type { RunnableConfig } from '@langchain/core/runnables';
import { z } from 'zod';
import { ensureLoggedIn } from '../../maf/modules/_shared/auth';
import type { AgentState, PageCatalogEntry, PageInfo } from '../state';
import type { LLMProvider } from '../llm/provider';
import { extractDomInfo } from '../utils/dom-extractor';
import { buildSitemapExplorerPrompt, extractJson } from '../utils/prompts';

export interface SitemapLink {
    text: string;
    href: string;
}

const sitemapLinkSchema = z.object({
    title: z.string(),
    url: z.string(),
});

const sitemapResponseSchema = z.array(sitemapLinkSchema);

export async function extractSitemapLinks(page: Page): Promise<SitemapLink[]> {
    return page.$$eval(
        'a[href]',
        (anchors) =>
            anchors
                .map((a) => ({
                    text: (a.textContent ?? '').trim().slice(0, 100),
                    href: a.getAttribute('href') ?? '',
                }))
                .filter(
                    (l) =>
                        l.text &&
                        l.href &&
                        !l.href.startsWith('javascript:') &&
                        !l.href.startsWith('mailto:') &&
                        l.href !== '#'
                ),
        []
    );
}

export async function extractSitemapLinksWithLLM(page: Page, llm: LLMProvider): Promise<SitemapLink[]> {
    const dom = await extractDomInfo(page);
    const prompt = buildSitemapExplorerPrompt(dom);
    const raw = await llm.chat([{ role: 'user', content: prompt }], { maxTokens: 4096 });
    const parsed = extractJson<unknown>(raw);
    const items = sitemapResponseSchema.parse(parsed);
    return items.map((item) => ({ text: item.title, href: item.url }));
}

export function buildSitemap(links: SitemapLink[], catalog: PageCatalogEntry[]): PageInfo[] {
    const seen = new Set<string>();
    const result: PageInfo[] = [];
    for (const link of links) {
        if (seen.has(link.href)) continue;
        seen.add(link.href);
        const known = catalog.some((c) => c.urlPattern && c.urlPattern.test(link.href));
        result.push({ title: link.text, url: link.href, hasPageEntity: known });
    }
    return result;
}

export async function sitemapExplorerNode(
    state: AgentState,
    config?: RunnableConfig
): Promise<Partial<AgentState>> {
    const page = config?.configurable?.page as Page | undefined;
    const llm = config?.configurable?.llm as LLMProvider | undefined;
    if (!page) throw new Error('page not provided in RunnableConfig.configurable');
    if (!llm) throw new Error('llm not provided in RunnableConfig.configurable');

    await ensureLoggedIn(page);
    await page.goto(state.env.baseUrl);
    await page.waitForLoadState('networkidle').catch(() => undefined);

    let links = await extractSitemapLinks(page);
    if (links.length === 0) {
        links = await extractSitemapLinksWithLLM(page, llm);
    }

    const sitemap = buildSitemap(links, state.availablePages);
    return { sitemap };
}
