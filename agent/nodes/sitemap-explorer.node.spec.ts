import { test, expect } from '../../fixtures';
import { extractSitemapLinks, buildSitemap, sitemapExplorerNode } from './sitemap-explorer.node';
import type { AgentState, LoginEnv } from '../state';
import type { Page } from '@playwright/test';
import type { RunnableConfig } from '@langchain/core/runnables';
import { MockChatModel } from '../llm/mock-chat-model';
import type { AgentLogger } from '../utils/logger';

// ---- 会话级目标站点（spec 2026-10-20 session-target-url §3.3）----

const CHAT_ENV: LoginEnv = { baseUrl: '', testServiceUrl: '', username: 'u', password: 'p', ignoreHttpsErrors: true };
const silentLogger = { log: () => {}, warn: () => {} } as unknown as AgentLogger;

/** 假 page：记录 goto 序列，url() 返回最后一次 goto（不做登录页回跳判定之外的模拟）。 */
function stubPage() {
    const gotos: string[] = [];
    const page = {
        goto: async (url: string) => {
            gotos.push(url);
        },
        waitForLoadState: async () => {},
        url: () => gotos[gotos.length - 1] ?? '',
        evaluate: async () => null, // sessionStorage 菜单映射：无
        // 显式链接提取：给一条假链接，避免落到 LLM 兜底（stub page 没有 DOM 摘要可给）
        $$eval: async () => [{ text: '首页', href: '#/home' }],
    } as unknown as Page;
    return { page, gotos };
}

function stubState(overrides: Partial<AgentState> = {}): AgentState {
    return { env: CHAT_ENV, availablePages: [], targetUrl: 'http://session.test', ...overrides } as AgentState;
}

/** 组节点 config：注入假 page / 模型 / 静默 logger / 记录式 login。 */
function stubConfig(page: Page, rec: { logins: number }, target?: { url: string }): RunnableConfig {
    return {
        configurable: {
            page,
            llm: new MockChatModel('[]'),
            logger: silentLogger,
            login: async () => {
                rec.logins += 1;
            },
            ...(target ? { target } : {}),
        },
    };
}

test('节点：目标取值链 config.target.url 优先于 state.targetUrl', async () => {
    const { page, gotos } = stubPage();
    const rec = { logins: 0 };
    const state = stubState();

    await sitemapExplorerNode(state, stubConfig(page, rec, { url: 'http://explicit.test/#/home' }));

    expect(gotos[0]).toBe('http://explicit.test/#/home');
});

test('节点：缺 config.target 时用 state.targetUrl，同 origin 走登录', async () => {
    const { page } = stubPage();
    const rec = { logins: 0 };
    const state = stubState();

    await sitemapExplorerNode(state, stubConfig(page, rec));

    expect(rec.logins).toBe(1);
});

test('节点：外站（origin 与会话目标不同）跳过 performLogin 与登录页回跳', async () => {
    const { page } = stubPage();
    const rec = { logins: 0 };
    const state = stubState();

    await sitemapExplorerNode(state, stubConfig(page, rec, { url: 'http://foreign.test/app' }));

    expect(rec.logins).toBe(0);
});

test('节点：收尾把 page 导航回会话目标站（恢复 ops 前提）', async () => {
    const { page, gotos } = stubPage();
    const rec = { logins: 0 };
    const state = stubState();

    await sitemapExplorerNode(state, stubConfig(page, rec, { url: 'http://foreign.test/app' }));

    expect(gotos[gotos.length - 1]).toBe('http://session.test');
});

test('节点：config.target 与 state.targetUrl 皆空时抛中文指引错', async () => {
    const { page } = stubPage();
    const rec = { logins: 0 };
    const state = stubState({ targetUrl: undefined });

    await expect(sitemapExplorerNode(state, stubConfig(page, rec))).rejects.toThrow(/目标站点未设置/);
});

test('extractSitemapLinks collects visible sidebar-like links', async ({ page }) => {
    await page.setContent(`
    <nav>
      <a href="#/app">Application</a>
      <a href="#/template">Template</a>
      <a href="javascript:;">Noop</a>
    </nav>
  `);
    const links = await extractSitemapLinks(page);
    expect(links.map((l) => l.text)).toEqual(['Application', 'Template']);
});

test('buildSitemap marks known pages by URL pattern', () => {
    const catalog = [
        { name: 'login', className: 'LoginPage', filePath: '', urlPattern: /login/ },
    ];
    const sitemap = buildSitemap(
        [
            { text: 'Login', href: 'https://host/#/login' },
            { text: 'New', href: 'https://host/#/new' },
        ],
        catalog
    );
    expect(sitemap.find((p) => p.title === 'Login')?.hasPageEntity).toBe(true);
    expect(sitemap.find((p) => p.title === 'New')?.hasPageEntity).toBe(false);
});
