/**
 * 浏览器会话生命周期持有者：start / restart / close。
 * 对外只暴露一个跨重启不变的 PageHolder（{ current }）——工具在执行时读 .current，
 * 因此重建页面无需重装任何工具（见 spec §3.4）。
 */
import { chromium } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { LoginEnv } from '../state';
import type { AgentLogger } from '../utils/logger';
import { performLogin } from '../utils/login';

/** 可热替换的 page 持有者；工具在执行时读 .current。 */
export interface PageHolder {
    current: Page;
}

export interface BrowserSessionOptions {
    env: LoginEnv;
    logger?: AgentLogger;
    /** 是否无头；缺省 false（对话式需人工观察） */
    headless?: boolean;
    /** 注入 launcher，便于单测；缺省 chromium.launch */
    launch?: (opts: { headless: boolean }) => Promise<Browser>;
    /** 注入登录函数，便于单测；缺省 performLogin */
    login?: (page: Page, env: LoginEnv) => Promise<void>;
}

export class BrowserSession {
    /** 工具执行时读 .current 取当前 page；restart 只改内容，不换引用。 */
    readonly holder: PageHolder = { current: undefined as unknown as Page };

    private readonly env: LoginEnv;
    private readonly logger?: AgentLogger;
    private readonly headless: boolean;
    private readonly launch: (opts: { headless: boolean }) => Promise<Browser>;
    private readonly login: (page: Page, env: LoginEnv) => Promise<void>;
    private browser: Browser | null = null;

    constructor(options: BrowserSessionOptions) {
        this.env = options.env;
        this.logger = options.logger;
        this.headless = options.headless ?? false;
        this.launch = options.launch ?? ((opts) => chromium.launch(opts));
        this.login = options.login ?? performLogin;
    }

    /**
     * 首次启动：launch → newContext → newPage → goto(目标站点) → login；写 holder.current。
     * 目标站点是会话级运行时状态（spec 2026-10-20 session-target-url §3.3），由调用方传入；
     * 未设置时抛中文指引错，绝不回落到 env.baseUrl 打开默认站。
     */
    async start(targetUrl?: string): Promise<Page> {
        if (!targetUrl) {
            throw new Error('目标站点未设置：请先用 /target <url> 指定，或在对话中给出站点 URL');
        }
        const browser = await this.launch({ headless: this.headless });
        try {
            const context = await browser.newContext({ ignoreHTTPSErrors: this.env.ignoreHttpsErrors });
            const page = await context.newPage();
            await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
            await this.login(page, this.env);

            this.browser = browser;
            this.holder.current = page;
            this.logger?.log('浏览器会话已就绪并完成登录');
            return page;
        } catch (error) {
            // 失败路径也要回收刚拉起的 browser：headless=false 下 goto/login 每次失败都会泄漏一个窗口。
            await browser.close().catch(() => {});
            throw error;
        }
    }

    /** 重建：关旧 browser（吞错）→ start(targetUrl)。 */
    async restart(targetUrl?: string): Promise<Page> {
        const previous = this.browser;
        this.browser = null;
        if (previous) {
            try {
                await previous.close();
            } catch (error) {
                // 旧实例往往已死，close 会 reject；吞掉才能保证重启不因「清理失败」而失败。
                this.logger?.warn(
                    `关闭旧浏览器失败（忽略并继续重建）：${error instanceof Error ? error.message : String(error)}`
                );
            }
        }
        const page = await this.start(targetUrl);
        this.logger?.log('浏览器会话已重建并重新登录');
        return page;
    }

    /**
     * 关闭并释放；幂等，重复调用安全。
     * 底层 close 抛错（浏览器已崩等）一律吞掉：退出路径不应二次报错掩盖主流程。
     */
    async close(): Promise<void> {
        const browser = this.browser;
        this.browser = null;
        if (!browser) return;
        try {
            await browser.close();
        } catch (error) {
            this.logger?.warn(
                `关闭浏览器失败（忽略并继续退出）：${error instanceof Error ? error.message : String(error)}`
            );
        }
    }
}
