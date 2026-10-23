/**
 * SitemapExplorer 节点：登录后探索应用页面，输出页面地图。
 * 优先从 sessionStorage 的应用菜单元数据中提取；回退到 <a href> 和 LLM。
 * 根据已知 page entity 目录标记每个页面是否已有对应 entity。
 */
import type { Page } from '@playwright/test';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage } from '@langchain/core/messages';
import { z } from 'zod';
import type { AgentState, PageCatalogEntry, PageInfo } from '../state';
import { extractDomInfo } from '../utils/dom-extractor';
import { buildSitemapExplorerPrompt } from '../prompt/nodes/sitemap-explorer.prompt';
import { extractJson } from '../utils/prompts';
import { performLogin } from '../utils/login';
import { AgentLogger } from '../utils/logger';
import { resolveNodeModel } from '../llm/chat-model';

export interface SitemapLink {
    text: string;
    href: string;
    /** 菜单层级路径（中文展示名），空数组表示顶层菜单 */
    menuPath?: string[];
    /** 菜单层级的英文路由 key，用于生成目录和类名 */
    menuKeys?: string[];
}

interface StoredMenuEntry {
    menuName: string;
    parentMenuNames?: string[];
    parentMenus?: string[];
    operable?: boolean;
    viewable?: boolean;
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

export async function extractSitemapLinksWithLLM(page: Page, model: BaseChatModel): Promise<SitemapLink[]> {
    const dom = await extractDomInfo(page);
    const prompt = buildSitemapExplorerPrompt(dom);
    const message = await model.invoke([new HumanMessage(prompt)]);
    const raw = String(message.text);
    const parsed = extractJson<unknown>(raw);
    const items = sitemapResponseSchema.parse(parsed);
    return items.map((item) => ({ text: item.title, href: item.url }));
}

/** 从 sessionStorage 的应用菜单映射中提取站点地图。 */
export async function extractSitemapFromSessionStorage(page: Page): Promise<SitemapLink[]> {
    const result = await page.evaluate(() => {
        const raw = sessionStorage.getItem('_menusMap');
        if (!raw) return null;
        try {
            const map = JSON.parse(raw) as Record<string, StoredMenuEntry>;
            const base = window.location.origin + window.location.pathname.replace(/#.*/, '');
            return Object.entries(map)
                .filter(([, entry]) => entry.viewable !== false)
                .map(([key, entry]) => ({
                    text: entry.menuName || key,
                    href: `${base}#/${key}`,
                    menuPath: entry.parentMenuNames ?? [],
                    menuKeys: entry.parentMenus ?? [],
                }));
        } catch {
            return null;
        }
    });
    return result ?? [];
}

export function buildSitemap(links: SitemapLink[], catalog: PageCatalogEntry[]): PageInfo[] {
    const seen = new Set<string>();
    const result: PageInfo[] = [];
    for (const link of links) {
        if (seen.has(link.href)) continue;
        seen.add(link.href);
        const known = catalog.some((c) => c.urlPattern && c.urlPattern.test(link.href));
        const depth = link.menuPath?.length ?? 0;
        const isTab = depth > 1;
        const parentUrl = isTab
            ? link.href.replace(/#\/[^#]*$/, `#/${link.menuKeys?.[link.menuKeys!.length - 1]}`)
            : undefined;
        const parentTitle = isTab ? link.menuPath?.[link.menuPath.length - 1] : undefined;
        result.push({
            title: link.text,
            url: link.href,
            hasPageEntity: known,
            menuPath: link.menuPath,
            menuKeys: link.menuKeys,
            isTab,
            parentUrl,
            parentTitle,
        });
    }
    return result;
}

/**
 * 目标站点解析（spec 2026-10-20 session-target-url §3.3）：
 * 显式入参（工具 args.url，经 config.target 透传）> 会话目标 state.targetUrl > env.baseUrl（旧链路兼容）。
 * 三者皆空抛中文指引错，绝不无目标裸奔。
 */
function resolveTarget(state: AgentState, config?: RunnableConfig): string {
    const explicit = (config?.configurable?.target as { url?: string } | undefined)?.url;
    const target = explicit ?? state.targetUrl ?? state.env.baseUrl;
    if (!target) {
        throw new Error('目标站点未设置：请先用 /target <url> 指定，或在对话中给出站点 URL');
    }
    return target;
}

/** 同源判定：目标与会话目标 origin 不同视为外站（探索外站不登录，见 spec §2.1）。 */
function isForeignOrigin(target: string, sessionTarget: string | undefined): boolean {
    if (!sessionTarget) return false;
    try {
        return new URL(target).origin !== new URL(sessionTarget).origin;
    } catch {
        return false;
    }
}

export async function sitemapExplorerNode(
    state: AgentState,
    config?: RunnableConfig
): Promise<Partial<AgentState>> {
    const page = config?.configurable?.page as Page | undefined;
    const model = resolveNodeModel(config, 4096);
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger();
    // 登录函数可注入（单测 seam）；生产缺省 performLogin
    const login =
        (config?.configurable?.login as ((page: Page, env: AgentState['env']) => Promise<void>) | undefined) ??
        performLogin;
    if (!page) throw new Error('page not provided in RunnableConfig.configurable');

    const target = resolveTarget(state, config);
    const foreign = isForeignOrigin(target, state.targetUrl);

    try {
        logger.log(`SitemapExplorer：打开 ${target}`);
        await page.goto(target);
        await page.waitForLoadState('networkidle').catch(() => undefined);

        // 外站（origin 与会话目标不同）没有本产品登录表单，跳过登录与登录页回跳（spec §2.1）
        if (!foreign) {
            await login(page, state.env);
            logger.log('SitemapExplorer：登录完成');

            // 登录成功后，如果页面仍停留在登录页（部分应用不会自动跳转），再尝试回到首页。
            let currentUrl = page.url();
            if (currentUrl.includes('/login') || currentUrl.includes('#/login')) {
                const fallbacks = [`${target}`, `${target}/#/index`, `${target}/index.html`, `${target}/#/dashboard`, `${target}/#/home`];
                for (const fb of fallbacks) {
                    logger.log(`SitemapExplorer：尝试跳转到 ${fb}`);
                    await page.goto(fb);
                    await page.waitForLoadState('networkidle').catch(() => undefined);
                    currentUrl = page.url();
                    if (!currentUrl.includes('/login') && !currentUrl.includes('#/login')) {
                        break;
                    }
                }
            }
        } else {
            logger.log('SitemapExplorer：目标为外站，跳过登录');
        }

        let links: SitemapLink[] = [];

        // 优先读取应用自身保存在 sessionStorage 中的菜单映射，准确率最高。
        links = await extractSitemapFromSessionStorage(page);
        logger.log(`SitemapExplorer：从 sessionStorage 提取到 ${links.length} 个菜单项`);

        if (links.length === 0) {
            links = await extractSitemapLinks(page);
            logger.log(`SitemapExplorer：显式链接提取到 ${links.length} 个`);
        }

        if (links.length === 0) {
            logger.log('SitemapExplorer：调用 LLM 识别导航菜单');
            links = await extractSitemapLinksWithLLM(page, model);
            logger.log(`SitemapExplorer：LLM 识别到 ${links.length} 个菜单项`);
        }

        const sitemap = buildSitemap(links, state.availablePages);
        logger.log(`SitemapExplorer：生成站点地图，共 ${sitemap.length} 个页面（已知 ${sitemap.filter((p) => p.hasPageEntity).length} 个）`);
        return { sitemap };
    } finally {
        // 收尾把 page 导航回会话目标站，恢复后续 ops 的页面前提（spec §3.3）；
        // 导航失败吞掉，不掩盖主流程错误。
        if (state.targetUrl) {
            await page.goto(state.targetUrl).catch(() => undefined);
        }
    }
}
