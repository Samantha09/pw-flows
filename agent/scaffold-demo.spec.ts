/**
 * 项目初始化：登录目标应用，提取菜单结构，自动生成 maf 风格的项目骨架。
 * 不录制任何页面操作，只提取静态结构信息。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test, expect } from '../fixtures';
import { loadLoginEnv } from './utils/env';
import { performLogin } from './utils/login';
import { extractDomInfo } from './utils/dom-extractor';
import {
    extractSitemapFromSessionStorage,
    extractSitemapLinks,
} from './nodes/sitemap-explorer.node';
import { scaffoldDemoProject } from './utils/project-scaffolder';
import { writeAgentConfig } from './config/agent-config';

test('为 demo 应用生成基础项目结构', async ({ page }) => {
    test.setTimeout(300_000);

    const outputRoot = path.resolve(
        process.env.AGENT_DEMO_ROOT ?? path.resolve(__dirname, '../demo-apps/default-demo')
    );
    const env = loadLoginEnv(path.resolve(process.cwd(), 'login.env'));

    // 访问应用根地址，等待登录页加载
    await page.goto(env.baseUrl);
    await page.waitForLoadState('networkidle').catch(() => undefined);

    console.log('登录前页面 URL：', page.url());
    console.log('登录前页面标题：', await page.title());

    // 提取登录表单 DOM（优先从 form 容器，失败则取整页）
    let loginDom = await extractDomInfo(page, { rootSelector: 'form' }).catch(() => undefined);
    if (!loginDom) {
        loginDom = await extractDomInfo(page);
    }

    // 登录
    await performLogin(page, env);

    // 登录成功后如果仍停留在登录页，尝试回到首页
    let currentUrl = page.url();
    if (currentUrl.includes('/login') || currentUrl.includes('#/login')) {
        const fallbacks = [
            env.baseUrl,
            `${env.baseUrl}/#/index`,
            `${env.baseUrl}/index.html`,
            `${env.baseUrl}/#/dashboard`,
        ];
        for (const target of fallbacks) {
            await page.goto(target);
            await page.waitForLoadState('networkidle').catch(() => undefined);
            currentUrl = page.url();
            if (!currentUrl.includes('/login') && !currentUrl.includes('#/login')) {
                break;
            }
        }
    }

    // 提取菜单结构：优先 sessionStorage，回退到 DOM 抓取
    let menuLinks = await extractSitemapFromSessionStorage(page);
    console.log('从 sessionStorage 提取到菜单项：', menuLinks.length);
    if (menuLinks.length === 0) {
        menuLinks = await extractSitemapLinks(page);
        console.log('从 DOM 链接提取到菜单项：', menuLinks.length);
    }

    if (menuLinks.length === 0) {
        throw new Error('未能从页面中提取到菜单结构');
    }

    // 生成项目骨架文件
    const files = scaffoldDemoProject({
        outputRoot,
        menuLinks,
        loginDom,
        baseUrl: env.baseUrl,
    });

    for (const file of files) {
        const fullPath = path.resolve(outputRoot, file.filePath);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });

        if (fs.existsSync(fullPath) && !file.filePath.endsWith('.gitkeep')) {
            console.log(`已存在，跳过：${file.filePath}`);
            continue;
        }

        fs.writeFileSync(fullPath, file.content);
        console.log(`已生成：${file.filePath}`);
    }

    // 自动生成 agent.config.json（扫描刚生成的 page/ops 文件）
    const configPath = writeAgentConfig(outputRoot);
    console.log('已生成配置：', configPath);

    // 验证关键产物存在
    expect(fs.existsSync(path.join(outputRoot, 'modules', '_shared', 'login.page.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outputRoot, 'modules', '_shared', 'auth.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outputRoot, 'routes', 'main.route.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outputRoot, 'routes', 'main.spec.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outputRoot, 'routes', 'main-cleanup.route.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outputRoot, 'routes', 'main-cleanup.spec.ts'))).toBe(true);

    console.log('项目骨架生成完成：', outputRoot);
});
