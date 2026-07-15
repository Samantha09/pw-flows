import type { Page } from '@playwright/test';
import { ensureLoggedIn } from '../../maf/modules/_shared/auth';
import type { AgentState, PageCatalogEntry, PageInfo } from '../state';

export interface SitemapLink {
    text: string;
    href: string;
}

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
    config: { page: Page }
): Promise<Partial<AgentState>> {
    await ensureLoggedIn(config.page);
    await config.page.goto(state.env.baseUrl);
    await config.page.waitForLoadState('networkidle').catch(() => undefined);
    const links = await extractSitemapLinks(config.page);
    const sitemap = buildSitemap(links, state.availablePages);
    return { sitemap };
}
