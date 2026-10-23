/**
 * 项目脚手架：纯函数生成器，不调用 LLM，只根据菜单结构/登录表单生成 maf 风格的基础文件。
 */
import * as path from 'path';
import type { DomInfo } from './dom-extractor';
import type { SitemapLink } from '../nodes/sitemap-explorer.node';

/** 驼峰转 kebab-case。 */
export function toKebabCase(input: string): string {
    return input
        .replace(/([a-z])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase();
}

/** 任意文本转合法的 camelCase 标识符。 */
export function toCamelCase(input: string): string {
    const cleaned = input.replace(/[^\w一-龥]+/g, ' ').trim();
    return cleaned
        .split(/\s+/)
        .map((part, index) =>
            index === 0
                ? part.charAt(0).toLowerCase() + part.slice(1)
                : part.charAt(0).toUpperCase() + part.slice(1)
        )
        .join('');
}

/** 任意文本转合法的 PascalCase 标识符。 */
export function toPascalCase(input: string): string {
    const cleaned = input.replace(/[^\w一-龥]+/g, ' ').trim();
    return cleaned
        .split(/\s+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');
}

export interface ModuleGroup {
    key: string;
    title: string;
    pages: SitemapLink[];
}

/** 从 href 的 hash 片段推导英文 slug，例如 #/realTimeProtection/riskWarning → real-time-protection。 */
function deriveKeyFromHref(href: string): string | undefined {
    const match = href.match(/#\/([^/]+)/);
    if (!match) return undefined;
    return toKebabCase(match[1]);
}

/** 从 href 的 hash 片段推导最后一级英文 slug，例如 #/realTimeProtection/riskWarning → risk-warning。 */
function derivePageKeyFromHref(href: string): string | undefined {
    const parts = href.replace(/^.*#\/|\/$/g, '').split('/').filter(Boolean);
    if (parts.length === 0) return undefined;
    return toKebabCase(parts[parts.length - 1]);
}

/** 判断字符串是否主要是中文。 */
function isChinese(text: string): boolean {
    return /[一-龥]/.test(text);
}

/** 判断菜单项是否属于「首页」这种不需要生成模块的顶层入口。 */
function isHomeMenu(link: SitemapLink): boolean {
    const title = link.menuPath?.[0] ?? link.text;
    return title === '首页' || title === 'Home' || title === 'home';
}

/** 从一组候选 key 中选出最佳 key：出现次数最多，平局时取更短的。 */
function pickBestKey(candidates: string[]): string {
    const counts = new Map<string, number>();
    for (const c of candidates) {
        const normalized = toKebabCase(c);
        counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].length - b[0].length;
    });
    return sorted[0]?.[0] ?? '';
}

/** 把菜单链接按一级菜单分组。 */
export function groupMenuByTopLevel(links: SitemapLink[]): ModuleGroup[] {
    const groups = new Map<string, { title: string; key: string; pages: SitemapLink[] }>();
    for (const link of links) {
        if (isHomeMenu(link)) continue;
        const menuPath = link.menuPath ?? [];
        const title = menuPath[0] ?? link.text;
        // 以 title 作为分组主键，避免同一一级菜单因 key 中英文不一致被拆开
        const groupKey = title;
        const existing = groups.get(groupKey);
        if (existing) {
            existing.pages.push(link);
        } else {
            groups.set(groupKey, { title, key: '', pages: [link] });
        }
    }

    // 第二轮：为每个 group 选择最佳 key（优先使用 menuKeys，回退到 href 推导）
    for (const group of groups.values()) {
        const menuKeyCandidates: string[] = [];
        const hrefCandidates: string[] = [];
        for (const page of group.pages) {
            const menuKeys = page.menuKeys ?? [];
            if (menuKeys[0] && !isChinese(menuKeys[0])) menuKeyCandidates.push(menuKeys[0]);
            const fromHref = deriveKeyFromHref(page.href);
            if (fromHref && !isChinese(fromHref)) hrefCandidates.push(fromHref);
        }

        if (menuKeyCandidates.length > 0) {
            group.key = pickBestKey(menuKeyCandidates);
        } else if (hrefCandidates.length > 0) {
            group.key = pickBestKey(hrefCandidates);
        } else {
            group.key = toKebabCase(group.title);
        }
    }

    return Array.from(groups.values());
}

/** 从 DOM 中查找最可能的选择器，找不到返回 undefined。 */
function findBestSelector(
    dom: DomInfo | undefined,
    predicates: Array<(el: import('./dom-extractor').DomElementInfo) => boolean | undefined>
): string | undefined {
    if (!dom) return undefined;
    for (const predicate of predicates) {
        const el = dom.elements.find(predicate);
        if (el?.selector) return el.selector;
    }
    return undefined;
}

/** 生成 login page entity 源码。 */
export function buildLoginPageEntity(dom?: DomInfo, baseUrl?: string): string {
    const formSelector =
        findBestSelector(dom, [
            (el) => el.tag === 'form' && (el.class?.includes('login') || el.class?.includes('login-form')),
            (el) => el.tag === 'form',
        ]) ?? '.login-form, form';

    const usernameSelector =
        findBestSelector(dom, [
            (el) => el.tag === 'input' &&
                (el.id === 'username' || el.name === 'username' || el.placeholder?.includes('用户名')),
            (el) => el.tag === 'input' &&
                (el.type === 'text' || el.type === 'email') &&
                (el.placeholder?.includes('用户名') || el.placeholder?.includes('账号') || el.placeholder?.includes('user')),
            (el) => el.tag === 'input' && el.type === 'text',
        ]) ?? 'input[type="text"]';

    const passwordSelector =
        findBestSelector(dom, [
            (el) => el.tag === 'input' &&
                (el.id === 'password' || el.name === 'password' || el.placeholder?.includes('密码')),
            (el) => el.tag === 'input' && el.type === 'password',
        ]) ?? 'input[type="password"]';

    const submitSelector =
        findBestSelector(dom, [
            (el) => el.tag === 'button' &&
                (el.class?.includes('login-button') || el.type === 'submit'),
            (el) => el.tag === 'button' && el.text?.includes('登录'),
            (el) => el.tag === 'button',
        ]) ?? 'button[type="submit"]';

    const verificationSelector =
        findBestSelector(dom, [
            (el) => el.tag === 'input' &&
                (el.id === 'verificationCode' || el.name === 'verificationCode' || el.placeholder?.includes('验证码')),
        ]) ?? 'input[name="verificationCode"]';

    return `import { expect, type Page, type Locator } from '@playwright/test';

/**
 * 登录页面实体。
 * 由 Agent 自动分析登录页 DOM 生成，仅包含定位器。
 */
export class LoginPage {
    constructor(private readonly page: Page) {}

    get loginForm(): Locator {
        return this.page.locator('${formSelector}').first();
    }

    get usernameInput(): Locator {
        return this.page.locator('${usernameSelector}').first();
    }

    get passwordInput(): Locator {
        return this.page.locator('${passwordSelector}').first();
    }

    get verificationInput(): Locator {
        return this.page.locator('${verificationSelector}').first();
    }

    get submitButton(): Locator {
        return this.page.locator('${submitSelector}').first();
    }

    /** 等待登录表单可见。 */
    async expectLoaded(): Promise<void> {
        await expect(this.loginForm).toBeVisible();
    }
}
`;
}

/** 生成 auth.ts 源码。 */
export function buildAuthTs(baseUrl: string): string {
    return `import type { Page } from '@playwright/test';
import { LoginPage } from './login.page';

/**
 * 登录与鉴权辅助。
 * 由 Agent 自动生成，后续可在所有子路线中复用。
 */

/** 安全检测当前页面是否已登录（部分文档会禁止读取 sessionStorage，需捕获异常）。 */
async function hasToken(page: Page): Promise<boolean> {
    return page.evaluate(() => {
        try {
            return !!sessionStorage.getItem('_token');
        } catch {
            return false;
        }
    });
}

/** 登录应用。 */
export async function login(page: Page): Promise<void> {
    const loginPage = new LoginPage(page);

    // 若当前已有 token，认为已登录
    if (await hasToken(page)) return;

    await page.goto('${baseUrl}');
    await page.waitForLoadState('networkidle').catch(() => undefined);

    const currentUrl = page.url();
    if (!currentUrl.includes('/login') && !currentUrl.includes('#/login')) {
        return;
    }

    await loginPage.expectLoaded();
    await loginPage.usernameInput.fill(process.env.LOGIN_USERNAME ?? '');
    await loginPage.passwordInput.fill(process.env.LOGIN_PASSWORD ?? '');

    const verificationCode = process.env.VERIFICATION_CODE;
    if (verificationCode) {
        await loginPage.verificationInput.fill(verificationCode);
    }

    await loginPage.submitButton.click();

    // 等待登录成功：URL 离开登录页或 sessionStorage 出现 token
    await page.waitForFunction(
        () => {
            try {
                const url = location.href;
                return !url.includes('/login') && !url.includes('#/login');
            } catch {
                return false;
            }
        },
        { timeout: 60_000 }
    ).catch(async () => {
        // URL 未变化时，继续等待 token
        await page.waitForFunction(
            () => {
                try {
                    return !!sessionStorage.getItem('_token');
                } catch {
                    return false;
                }
            },
            { timeout: 60_000 }
        );
    });
}

/** 确保已登录，未登录时执行登录。 */
export async function ensureLoggedIn(page: Page): Promise<void> {
    if (!(await hasToken(page))) {
        await login(page);
    }
}
`;
}

/** 生成 page 的唯一 key，优先从 href 最后一级推导，回退到文本。 */
function derivePageKey(page: SitemapLink): string {
    const fromHref = derivePageKeyFromHref(page.href);
    if (fromHref && !isChinese(fromHref)) return fromHref;
    return toKebabCase(page.text);
}

/** 根据 module key 和 page key 生成 page entity 类名。 */
function buildPageEntityClassName(moduleKey: string, pageKey: string): string {
    return `${toPascalCase(moduleKey)}${toPascalCase(pageKey)}Page`;
}

/** 生成占位 page entity 源码。 */
export function buildPlaceholderPageEntity(
    moduleKey: string,
    moduleTitle: string,
    page: SitemapLink,
    parentPage?: SitemapLink
): string {
    const pageKey = derivePageKey(page);
    const className = buildPageEntityClassName(moduleKey, pageKey);
    const menuPath = buildPageMenuPath(page, moduleTitle);
    const menuTitle = page.text;

    // Tab 页：先通过左侧菜单进入父页面，再点击页面内的 Tab 标签
    if (parentPage) {
        const parentMenuPath = buildPageMenuPath(parentPage, moduleTitle);
        const parentTitle = parentMenuPath[parentMenuPath.length - 1];
        const parentParents = parentMenuPath.slice(0, -1);
        const parentParentsText = JSON.stringify(parentParents);

        return `import { expect, type Page, type Locator } from '@playwright/test';
import { clickMenuItemByText, waitForContentLoaded } from '../../../../../agent/utils/menu';
import { clickTabByText } from '../../../../../agent/utils/tab-explorer';

/**
 * ${menuPath.join(' → ')} 页面实体。
 * 由 Agent 项目脚手架自动生成的占位文件，录制后会由 generate:entity 覆盖为完整实现。
 */
export class ${className} {
    constructor(private readonly page: Page) {}

    /** 通过父页面菜单 + Tab 标签进入本页面。 */
    async navigateViaMenu(): Promise<void> {
        await clickMenuItemByText(this.page, '${parentTitle}', ${parentParentsText});
        await clickTabByText(this.page, '${menuTitle}');
    }

    /** 等待页面内容加载完成（占位，录制后替换为更精确的断言）。 */
    async expectLoaded(): Promise<void> {
        await waitForContentLoaded(this.page);
    }
}
`;
    }

    // 普通菜单页：直接通过左侧菜单进入
    const parents = menuPath.slice(0, -1);
    const parentsText = JSON.stringify(parents);

    return `import { expect, type Page, type Locator } from '@playwright/test';
import { clickMenuItemByText } from '../../../../../agent/utils/menu';

/**
 * ${menuPath.join(' → ')} 页面实体。
 * 由 Agent 项目脚手架自动生成的占位文件，录制后会由 generate:entity 覆盖为完整实现。
 */
export class ${className} {
    constructor(private readonly page: Page) {}

    /** 页面标题定位器占位。 */
    get pageHeading(): Locator {
        return this.page.locator('body');
    }

    /** 通过菜单导航进入本页面。 */
    async navigateViaMenu(): Promise<void> {
        await clickMenuItemByText(this.page, '${menuTitle}', ${parentsText});
    }

    /** 等待页面加载完成。 */
    async expectLoaded(): Promise<void> {
        await expect(this.pageHeading).toBeVisible();
    }
}
`;
}

/** 生成单页面占位 mock 数据源码。 */
export function buildPlaceholderPageMock(
    moduleKey: string,
    moduleTitle: string,
    page: SitemapLink
): string {
    const pageKey = derivePageKey(page);
    const constName = toCamelCase(pageKey);
    const menuPath = buildPageMenuPath(page, moduleTitle);

    return `/**
 * ${moduleTitle} → ${page.text} 页面 mock 数据。
 * 由 Agent 项目脚手架自动生成，录制后补充真实测试数据。
 */

export const ${constName}Mock = {
    title: '${page.text}',
    key: '${pageKey}',
    menuPath: ${JSON.stringify(menuPath)},
    placeholder: '由 Agent 自动生成的占位数据，后续由录制或 PageMiner 补充',
} as const;
`;
}

/** 补全 menuPath，确保包含页面自身标题。 */
function buildPageMenuPath(page: SitemapLink, moduleTitle: string): string[] {
    const path = page.menuPath ?? [];
    if (path.length === 0) return [moduleTitle, page.text];
    if (path[path.length - 1] === page.text) return path;
    return [...path, page.text];
}

/** 过滤掉菜单中的模块自身入口，并把父页面排在 Tab 页之前。 */
export function getModulePages(group: ModuleGroup): SitemapLink[] {
    return group.pages
        .filter((p) => {
            const path = p.menuPath ?? [];
            // 排除 menuPath 为空且标题与模块名相同的条目（模块自身入口）
            if (path.length === 0 && p.text === group.title) return false;
            return true;
        })
        .sort((a, b) => (a.menuPath?.length ?? 0) - (b.menuPath?.length ?? 0));
}

/** 判断页面是否为二级页面内的 Tab 项。 */
function isTabPage(page: SitemapLink): boolean {
    return (page.menuPath?.length ?? 0) > 1;
}

/** 查找 Tab 页对应的父页面。 */
function findParentPage(group: ModuleGroup, page: SitemapLink): SitemapLink | undefined {
    if (!isTabPage(page)) return undefined;
    const parentPath = page.menuPath!.slice(0, -1);
    const parentTitle = page.menuPath![page.menuPath!.length - 1];
    return group.pages.find((p) => {
        const pPath = p.menuPath ?? [];
        return p.text === parentTitle && pPath.length === parentPath.length && pPath.every((v, i) => v === parentPath[i]);
    });
}

/** 生成 data/<module>.mock.ts 源码。 */
export function buildModuleMock(moduleTitle: string, moduleKey: string, pages: SitemapLink[]): string {
    const constName = toCamelCase(moduleKey);
    const menuConstName = `${constName}Menu`;
    const mockConstName = `${constName}Mock`;
    const pageEntries = pages.map((p) => {
        const pageKey = derivePageKey(p);
        const menuPath = buildPageMenuPath(p, moduleTitle);
        return `    { title: '${p.text}', key: '${pageKey}', menuPath: ${JSON.stringify(menuPath)} },`;
    }).join('\n');

    return `/**
 * ${moduleTitle} 模块的占位 mock 数据与菜单定义。
 * 由 Agent 自动分析应用菜单结构生成，后续可补充真实测试数据。
 */

export const ${menuConstName} = {
    title: '${moduleTitle}',
    key: '${moduleKey}',
    pages: [
${pageEntries}
    ],
} as const;

export const ${mockConstName} = {
    module: '${moduleTitle}',
    placeholder: '由 Agent 自动生成的占位数据，后续由录制或 PageMiner 补充',
};
`;
}

/** 生成 config/<module>.config.json 内容（统一三段式：_docs/metadata/data，用例集合为 data.testCases）。 */
export function buildModuleConfig(moduleTitle: string, moduleKey: string, pages: SitemapLink[]): string {
    const config = {
        _docs: {
            description: `${moduleTitle} 模块的占位配置，由 Agent 项目脚手架自动生成`,
            testCases:
                '通用冒烟用例占位：进入页面 → 等待加载 → 验证关键操作入口存在。menuPath 为菜单导航路径（逐级菜单文案）；steps 中 step 为步骤描述、action 为动作标识（navigateViaMenu/expectLoaded/expectPrimaryActionsVisible）。录制后每个页面对应一个子目录，会生成更详细的单页 config',
        },
        metadata: {
            module: moduleTitle,
            moduleKey,
            placeholder: true,
        },
        data: {
            testCases: pages.map((p) => ({
                id: derivePageKey(p),
                name: p.text,
                menuPath: buildPageMenuPath(p, moduleTitle),
                steps: [
                    { step: '通过菜单导航进入页面', action: 'navigateViaMenu' },
                    { step: '等待页面主要内容加载完成', action: 'expectLoaded' },
                    { step: '验证查询/刷新等核心按钮可见', action: 'expectPrimaryActionsVisible' },
                ],
            })),
        },
    };
    return JSON.stringify(config, null, 2);
}

/** 生成单页面占位 ops 源码。 */
export function buildPlaceholderPageOps(
    moduleKey: string,
    moduleTitle: string,
    page: SitemapLink
): string {
    const pageKey = derivePageKey(page);
    const className = buildPageEntityClassName(moduleKey, pageKey);
    const menuPath = buildPageMenuPath(page, moduleTitle);

    return `import { expect, type Page } from '@playwright/test';
import { ${className} } from './${pageKey}.page';

/**
 * ${menuPath.join(' → ')} 页面操作集合。
 * 由 Agent 项目脚手架自动生成的占位文件，录制后会由 PageMiner 覆盖为完整实现。
 */

/** 通过菜单导航进入本页面并等待加载完成。 */
export async function navigateToPage(page: Page): Promise<void> {
    const pageObj = new ${className}(page);
    await pageObj.navigateViaMenu();
    await pageObj.expectLoaded();
}

/** 断言页面已加载。 */
export async function expectPageLoaded(page: Page): Promise<void> {
    const pageObj = new ${className}(page);
    await pageObj.expectLoaded();
}

/** 按关键字搜索。 */
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    // TODO: 录制后补充搜索输入框定位和断言
    console.log('searchByKeyword 占位：', keyword);
}

/** 点击新增按钮。 */
export async function clickAddButton(page: Page): Promise<void> {
    // TODO: 录制后补充新增按钮定位和点击
    console.log('clickAddButton 占位');
}

/** 点击指定名称行的编辑按钮。 */
export async function clickEditButtonFor(page: Page, name: string): Promise<void> {
    // TODO: 录制后补充行内编辑定位器和点击
    console.log('clickEditButtonFor 占位：', name);
}

/** 点击指定名称行的删除按钮。 */
export async function clickDeleteButtonFor(page: Page, name: string): Promise<void> {
    // TODO: 录制后补充行内删除定位器和点击
    console.log('clickDeleteButtonFor 占位：', name);
}

/** 切换指定名称行的启用/禁用状态。 */
export async function toggleStatusFor(page: Page, name: string): Promise<void> {
    // TODO: 录制后补充状态开关定位器和点击
    console.log('toggleStatusFor 占位：', name);
}
`;
}

/** 生成 routes/<module>/<page>.route.ts 源码。 */
export function buildPlaceholderPageRoute(
    moduleKey: string,
    moduleTitle: string,
    page: SitemapLink
): string {
    const pageKey = derivePageKey(page);
    const functionName = `run${toPascalCase(pageKey)}Route`;

    return `import { test, type Page } from '../../../../fixtures';
import { navigateToPage } from '../../modules/${moduleKey}/${pageKey}/${pageKey}.ops';

/**
 * ${moduleTitle} → ${page.text} 子路线。
 * 由 Agent 项目脚手架自动生成的占位文件，录制后会补充具体业务步骤。
 */
export async function ${functionName}(page: Page): Promise<void> {
    await test.step('进入${page.text}页', async () => {
        await navigateToPage(page);
    });

    // TODO: 录制后补充 CRUD 等业务步骤
}
`;
}

/** 生成 routes/<module>/<page>.spec.ts 源码。 */
export function buildPlaceholderPageRouteSpec(
    moduleKey: string,
    moduleTitle: string,
    page: SitemapLink
): string {
    const pageKey = derivePageKey(page);
    const functionName = `run${toPascalCase(pageKey)}Route`;

    return `import { test } from '../../../../fixtures';
import { ${functionName} } from './${pageKey}.route';

test('${moduleTitle} → ${page.text} 子路线', async ({ page }) => {
    test.setTimeout(300_000);
    await ${functionName}(page);
});
`;
}

/** 生成 routes/<module>/<page>-cleanup.route.ts 源码。 */
export function buildPlaceholderPageCleanupRoute(
    moduleKey: string,
    moduleTitle: string,
    page: SitemapLink
): string {
    const pageKey = derivePageKey(page);
    const functionName = `run${toPascalCase(pageKey)}CleanupRoute`;

    return `import { test, type Page } from '../../../../fixtures';

/**
 * ${moduleTitle} → ${page.text} 子路线清理。
 * 由 Agent 项目脚手架自动生成的占位文件，录制后补充该子路线产生的数据清理逻辑。
 */
export async function ${functionName}(page: Page): Promise<void> {
    await test.step('${page.text} 清理占位', async () => {
        console.log('${moduleTitle} → ${page.text} 暂无清理步骤');
    });
}
`;
}

/** 生成 routes/<module>/<page>-cleanup.spec.ts 源码。 */
export function buildPlaceholderPageCleanupRouteSpec(
    moduleKey: string,
    moduleTitle: string,
    page: SitemapLink
): string {
    const pageKey = derivePageKey(page);
    const functionName = `run${toPascalCase(pageKey)}CleanupRoute`;

    return `import { test } from '../../../../fixtures';
import { ${functionName} } from './${pageKey}-cleanup.route';

test('${moduleTitle} → ${page.text} 子路线清理', async ({ page }) => {
    test.setTimeout(120_000);
    await ${functionName}(page);
});
`;
}

/** 生成 routes/pre-test/pre-test-setup.route.ts 源码。 */
export function buildPreTestSetupRoute(): string {
    return `import { test, type Page } from '../../../../fixtures';
import { login } from '../../modules/_shared/auth';

/**
 * 测试前准备路线。
 * 由 Agent 自动生成，当前仅包含登录，后续补充测试前必备环境准备工作。
 */

export async function runPreTestSetupRoute(page: Page): Promise<void> {
    await test.step('登录', async () => {
        await login(page);
    });

    // TODO: 补充测试前准备步骤，例如：重建策略模板、确保应用存在、启用功能开关等
    await test.step('测试前准备占位', async () => {
        console.log('暂无测试前准备步骤');
    });
}
`;
}

/** 生成 routes/pre-test/pre-test-setup.spec.ts 源码。 */
export function buildPreTestSetupSpec(): string {
    return `import { test } from '../../../../fixtures';
import { runPreTestSetupRoute } from './pre-test-setup.route';

test('测试前准备', async ({ page }) => {
    test.setTimeout(300_000);
    await runPreTestSetupRoute(page);
});
`;
}

/** 生成 routes/pre-test/pre-test-setup-cleanup.route.ts 源码。 */
export function buildPreTestSetupCleanupRoute(): string {
    return `import { test, type Page } from '../../../../fixtures';

/**
 * 测试前准备清理路线。
 * 由 Agent 自动生成，当前为空骨架，后续按需补充。
 */

export async function runPreTestSetupCleanupRoute(page: Page): Promise<void> {
    await test.step('测试前准备清理占位', async () => {
        console.log('暂无测试前准备清理步骤');
    });
}
`;
}

/** 生成 routes/pre-test/pre-test-setup-cleanup.spec.ts 源码。 */
export function buildPreTestSetupCleanupSpec(): string {
    return `import { test } from '../../../../fixtures';
import { runPreTestSetupCleanupRoute } from './pre-test-setup-cleanup.route';

test('测试前准备清理', async ({ page }) => {
    test.setTimeout(120_000);
    await runPreTestSetupCleanupRoute(page);
});
`;
}

/** 生成 routes/main.route.ts 源码。 */
export function buildMainRoute(groups: ModuleGroup[]): string {
    const imports = groups
        .map((g) => `import { run${toPascalCase(g.key)}Route } from './${g.key}/${g.key}.route';`)
        .join('\n');
    const calls = groups
        .map(
            (g) =>
                `    await runStep('${g.title}', async () => { await run${toPascalCase(g.key)}Route(page); });`
        )
        .join('\n');

    return `import { test, type Page } from '../../../fixtures';
import { login } from '../modules/_shared/auth';
import { runPreTestSetupRoute } from './pre-test/pre-test-setup.route';
import * as path from 'path';
${imports ? '\n' + imports : ''}

/**
 * 主路线：登录 → 测试前准备 → 各模块子路线。
 * 由 Agent 自动生成，子路线按模块增量接入。
 */

interface FailureInfo {
    step: string;
    error: unknown;
}

export async function runMainRoute(page: Page): Promise<void> {
    const failures: FailureInfo[] = [];

    const runStep = async (name: string, fn: () => Promise<void>): Promise<void> => {
        try {
            await fn();
        } catch (error) {
            failures.push({ step: name, error });
            const shot = path.join('test-results', \`main-\${Date.now()}.png\`);
            await page.screenshot({ path: shot, fullPage: true }).catch(() => undefined);
            console.log(\`[main] 步骤「\${name}」失败：\${error}\`);
        }
    };

    await test.step('登录', async () => {
        await login(page);
    });

    await test.step('测试前准备', async () => {
        await runPreTestSetupRoute(page);
    });

    // 按模块增量接入子路线；单个子路线失败不影响后续步骤
${calls}

    if (failures.length > 0) {
        console.error(\`[main] 共有 \${failures.length} 个步骤失败\`);
        for (const f of failures) {
            console.error(\`  - \${f.step}\`);
        }
    }
}
`;
}

/** 生成 routes/main.spec.ts 源码。 */
export function buildMainSpec(): string {
    return `import { test } from '../../../fixtures';
import { runMainRoute } from './main.route';

test('主路线：登录 → 测试前准备 → 各模块子路线', async ({ page }) => {
    test.setTimeout(600_000);
    await runMainRoute(page);
});
`;
}

/** 生成 routes/main-cleanup.route.ts 源码。 */
export function buildMainCleanupRoute(groups: ModuleGroup[]): string {
    const imports = groups
        .map((g) => `import { run${toPascalCase(g.key)}CleanupRoute } from './${g.key}/${g.key}-cleanup.route';`)
        .join('\n');
    const calls = groups
        .slice()
        .reverse()
        .map(
            (g) =>
                `    await test.step('${g.title} 清理', async () => { await run${toPascalCase(g.key)}CleanupRoute(page); });`
        )
        .join('\n');

    return `import { test, type Page } from '../../../fixtures';
import { runPreTestSetupCleanupRoute } from './pre-test/pre-test-setup-cleanup.route';
${imports ? '\n' + imports : ''}

/**
 * 主路线清理：按与主路线相反的顺序执行清理操作。
 * 由 Agent 自动生成，子路线清理后续按需补充。
 */

export async function runMainCleanupRoute(page: Page): Promise<void> {
    // 按模块逆序执行清理子路线
${calls}

    await test.step('测试前准备清理', async () => {
        await runPreTestSetupCleanupRoute(page);
    });
}
`;
}

/** 生成 routes/main-cleanup.spec.ts 源码。 */
export function buildMainCleanupSpec(): string {
    return `import { test } from '../../../fixtures';
import { runMainCleanupRoute } from './main-cleanup.route';

test('主路线清理', async ({ page }) => {
    test.setTimeout(120_000);
    await runMainCleanupRoute(page);
});
`;
}

/** 生成 routes/<module>/<module>-cleanup.route.ts 源码。 */
export function buildModuleCleanupRoute(moduleKey: string, moduleTitle: string, pages: SitemapLink[]): string {
    const functionName = `run${toPascalCase(moduleKey)}CleanupRoute`;
    const imports = pages
        .map((p) => {
            const pageKey = derivePageKey(p);
            const cleanupFunctionName = `run${toPascalCase(pageKey)}CleanupRoute`;
            return `import { ${cleanupFunctionName} } from './${pageKey}-cleanup.route';`;
        })
        .join('\n');

    const pageCleanupSteps = pages
        .slice()
        .reverse()
        .map((p) => {
            const pageKey = derivePageKey(p);
            const cleanupFunctionName = `run${toPascalCase(pageKey)}CleanupRoute`;
            return `    await test.step('${p.text} 清理', async () => {
        await ${cleanupFunctionName}(page);
    });`;
        })
        .join('\n');

    return `import { test, type Page } from '../../../../fixtures';
${imports}

/**
 * ${moduleTitle} 模块清理路线。
 * 由 Agent 项目脚手架自动生成，调用各子路线的清理逻辑。
 */
export async function ${functionName}(page: Page): Promise<void> {
${pageCleanupSteps}
}
`;
}

/** 生成 routes/<module>/<module>-cleanup.spec.ts 源码。 */
export function buildModuleCleanupSpec(moduleKey: string, moduleTitle: string): string {
    const functionName = `run${toPascalCase(moduleKey)}CleanupRoute`;
    return `import { test } from '../../../../fixtures';
import { ${functionName} } from './${moduleKey}-cleanup.route';

test('${moduleTitle} 模块清理', async ({ page }) => {
    test.setTimeout(120_000);
    await ${functionName}(page);
});
`;
}

/** 生成 routes/<module>/<module>.route.ts 源码。 */
export function buildModuleRoute(moduleKey: string, moduleTitle: string, pages: SitemapLink[]): string {
    const functionName = `run${toPascalCase(moduleKey)}Route`;
    const imports = pages
        .map((p) => {
            const pageKey = derivePageKey(p);
            const routeFunctionName = `run${toPascalCase(pageKey)}Route`;
            return `import { ${routeFunctionName} } from './${pageKey}.route';`;
        })
        .join('\n');

    const pageSteps = pages
        .map((p) => {
            const pageKey = derivePageKey(p);
            const routeFunctionName = `run${toPascalCase(pageKey)}Route`;
            return `    await test.step('${p.text}', async () => {
        await ${routeFunctionName}(page);
    });`;
        })
        .join('\n');

    return `import { test, type Page } from '../../../../fixtures';
${imports}

/**
 * ${moduleTitle} 模块总路线。
 * 由 Agent 项目脚手架自动生成的初始 route，录制后会按需补充具体业务步骤。
 */
export async function ${functionName}(page: Page): Promise<void> {
${pageSteps}
}
`;
}

/** 生成 routes/<module>/<module>.spec.ts 源码。 */
export function buildModuleSpec(moduleKey: string, moduleTitle: string): string {
    const functionName = `run${toPascalCase(moduleKey)}Route`;
    return `import { test } from '../../../../fixtures';
import { ${functionName} } from './${moduleKey}.route';

test('${moduleTitle} 模块总路线', async ({ page }) => {
    test.setTimeout(600_000);
    await ${functionName}(page);
});
`;
}

export interface ScaffoldedFile {
    filePath: string;
    content: string;
}

/** 根据菜单结构和登录 DOM 生成完整的项目骨架文件列表。 */
export function scaffoldDemoProject(params: {
    outputRoot: string;
    menuLinks: SitemapLink[];
    loginDom?: DomInfo;
    baseUrl: string;
}): ScaffoldedFile[] {
    const { outputRoot, menuLinks, loginDom, baseUrl } = params;
    const modulesDir = path.join(outputRoot, 'modules', '_shared');
    const configDir = path.join(outputRoot, 'config');
    const routesDir = path.join(outputRoot, 'routes');

    const groups = groupMenuByTopLevel(menuLinks);
    const files: ScaffoldedFile[] = [];

    files.push({
        filePath: path.join(modulesDir, 'login.page.ts'),
        content: buildLoginPageEntity(loginDom, baseUrl),
    });
    files.push({
        filePath: path.join(modulesDir, 'auth.ts'),
        content: buildAuthTs(baseUrl),
    });

    files.push({ filePath: path.join(configDir, '.gitkeep'), content: '' });

    for (const group of groups) {
        const modulePages = getModulePages(group);

        // 为每个页面预生成占位 page entity、mock 数据、ops
        for (const page of modulePages) {
            const pageKey = derivePageKey(page);
            const parentPage = findParentPage(group, page);
            const pageDir = path.join(outputRoot, 'modules', group.key, pageKey);
            files.push({
                filePath: path.join(pageDir, `${pageKey}.page.ts`),
                content: buildPlaceholderPageEntity(group.key, group.title, page, parentPage),
            });
            files.push({
                filePath: path.join(pageDir, `${pageKey}.mock.ts`),
                content: buildPlaceholderPageMock(group.key, group.title, page),
            });
            files.push({
                filePath: path.join(pageDir, `${pageKey}.ops.ts`),
                content: buildPlaceholderPageOps(group.key, group.title, page),
            });

            // 每个页面预置子路线及清理路线
            files.push({
                filePath: path.join(routesDir, group.key, `${pageKey}.route.ts`),
                content: buildPlaceholderPageRoute(group.key, group.title, page),
            });
            files.push({
                filePath: path.join(routesDir, group.key, `${pageKey}.spec.ts`),
                content: buildPlaceholderPageRouteSpec(group.key, group.title, page),
            });
            files.push({
                filePath: path.join(routesDir, group.key, `${pageKey}-cleanup.route.ts`),
                content: buildPlaceholderPageCleanupRoute(group.key, group.title, page),
            });
            files.push({
                filePath: path.join(routesDir, group.key, `${pageKey}-cleanup.spec.ts`),
                content: buildPlaceholderPageCleanupRouteSpec(group.key, group.title, page),
            });
        }

        files.push({
            filePath: path.join(configDir, `${group.key}.config.json`),
            content: buildModuleConfig(group.title, group.key, modulePages),
        });

        // 每个模块预置总路线，调用各子路线
        files.push({
            filePath: path.join(routesDir, group.key, `${group.key}.route.ts`),
            content: buildModuleRoute(group.key, group.title, modulePages),
        });
        files.push({
            filePath: path.join(routesDir, group.key, `${group.key}.spec.ts`),
            content: buildModuleSpec(group.key, group.title),
        });

        // 每个模块预置清理路线，调用各子路线清理
        files.push({
            filePath: path.join(routesDir, group.key, `${group.key}-cleanup.route.ts`),
            content: buildModuleCleanupRoute(group.key, group.title, modulePages),
        });
        files.push({
            filePath: path.join(routesDir, group.key, `${group.key}-cleanup.spec.ts`),
            content: buildModuleCleanupSpec(group.key, group.title),
        });
    }

    files.push({
        filePath: path.join(routesDir, 'main.route.ts'),
        content: buildMainRoute(groups),
    });
    files.push({
        filePath: path.join(routesDir, 'main.spec.ts'),
        content: buildMainSpec(),
    });
    files.push({
        filePath: path.join(routesDir, 'main-cleanup.route.ts'),
        content: buildMainCleanupRoute(groups),
    });
    files.push({
        filePath: path.join(routesDir, 'main-cleanup.spec.ts'),
        content: buildMainCleanupSpec(),
    });

    const preTestDir = path.join(routesDir, 'pre-test');
    files.push({
        filePath: path.join(preTestDir, 'pre-test-setup.route.ts'),
        content: buildPreTestSetupRoute(),
    });
    files.push({
        filePath: path.join(preTestDir, 'pre-test-setup.spec.ts'),
        content: buildPreTestSetupSpec(),
    });
    files.push({
        filePath: path.join(preTestDir, 'pre-test-setup-cleanup.route.ts'),
        content: buildPreTestSetupCleanupRoute(),
    });
    files.push({
        filePath: path.join(preTestDir, 'pre-test-setup-cleanup.spec.ts'),
        content: buildPreTestSetupCleanupSpec(),
    });

    return files;
}
