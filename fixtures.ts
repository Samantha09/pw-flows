import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';

type WorkerFixtures = {
    /** 整个测试运行期间复用同一浏览器上下文 */
    sharedContext: BrowserContext;
    /** 整个测试运行期间复用同一标签页，用例/文件之间不关闭 */
    sharedPage: Page;
};

/**
 * 扩展 Playwright 默认 fixture：单 worker 内共用 browser / context / page，
 * 全部用例执行完毕后再关闭浏览器。
 */
export const test = base.extend<{}, WorkerFixtures>({
    sharedContext: [
        async ({ browser }, use) => {
            // 录屏：fixtures 自建 context 会绕过 use.video，故用环境变量显式开启
            // （playwright.video.config.ts 会设置 MAF_RECORD_VIDEO）
            const recordVideoDir = process.env.MAF_RECORD_VIDEO;
            const context = await browser.newContext(
                recordVideoDir
                    ? { recordVideo: { dir: recordVideoDir, size: { width: 1280, height: 720 } } }
                    : {}
            );
            await use(context);
            await context.close();
        },
        { scope: 'worker' },
    ],

    sharedPage: [
        async ({ sharedContext }, use) => {
            const page = await sharedContext.newPage();
            await use(page);
        },
        { scope: 'worker' },
    ],

    context: async ({ sharedContext }, use) => {
        await use(sharedContext);
    },

    page: async ({ sharedPage }, use) => {
        await use(sharedPage);
    },
});

export { expect };
export type { Page };
