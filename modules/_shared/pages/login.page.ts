import { expect, type Page } from '@playwright/test';

/**
 * 与 @secsmart/login 默认表单字段一致（#userName / #userPwd / .login-button）
 */
export class LoginPage {
    get loginForm() {
        return this.page.locator('.t-login-form');
    }

    get usernameInput() {
        return this.page.locator('#userName');
    }

    get passwordInput() {
        return this.page.locator('#userPwd');
    }

    get submitButton() {
        return this.page.locator('button.login-button');
    }

    get verificationInput() {
        return this.page.locator('#verificationCode');
    }

    constructor(private readonly page: Page) {}

    /** 当前路由是否为登录页（避免把含 login 子串的其它路由误判为登录页） */
    static isLoginRoute(url: string): boolean {
        return /#\/login(?:[/?]|$)/.test(url) || /\/login(?:[/?]|$)/.test(url);
    }

    isOnLoginPage(): boolean {
        return LoginPage.isLoginRoute(this.page.url());
    }

    /** 读取登录 token；about:blank 等无 storage 权限的文档会返回 null */
    private async getToken(): Promise<string | null> {
        try {
            return await this.page.evaluate(() => sessionStorage.getItem('_token'));
        } catch {
            return null;
        }
    }

    /** 敏感标签表单的规则类型依赖 _dic.labelType，登录后需等字典可用 */
    private async hasRequiredDictionary(): Promise<boolean> {
        try {
            return await this.page.evaluate(() => {
                const raw = sessionStorage.getItem('_dic');
                if (!raw) {
                    return false;
                }
                const dic = JSON.parse(raw);
                return Array.isArray(dic?.labelType) && dic.labelType.length > 0;
            });
        } catch {
            return false;
        }
    }

    /** 登录页 getDic 不返回 Promise，自动化拿到 token 后可能需要主动补拉一次字典 */
    private async fetchAndStoreDictionary(): Promise<boolean> {
        try {
            return await this.page.evaluate(async () => {
                const token = sessionStorage.getItem('_token');
                if (!token) {
                    return false;
                }
                const tenantCode = sessionStorage.getItem('_tenantCode');
                const response = await fetch(`/ada/app/dict?_stamp=${Date.now()}`, {
                    headers: {
                        'Accept-Language': 'zh-CN',
                        token,
                        Authorization: token,
                        tenantCode: tenantCode && tenantCode !== 'null' ? tenantCode : '',
                    },
                });
                const payload = await response.json().catch(() => undefined);
                if (payload?.status !== 0) {
                    return false;
                }
                const dic = payload.data || {};
                sessionStorage.setItem('_dic', JSON.stringify(dic));
                return Array.isArray(dic?.labelType) && dic.labelType.length > 0;
            });
        } catch {
            return false;
        }
    }

    async expectRequiredDictionaryReady(options?: { timeout?: number }) {
        const timeout = options?.timeout ?? 5_000;
        await expect
            .poll(
                async () => {
                    if (await this.hasRequiredDictionary()) {
                        return true;
                    }
                    return this.fetchAndStoreDictionary();
                },
                {
                    timeout,
                    intervals: [500, 1_000],
                    message: '登录后数据字典 _dic.labelType 未就绪',
                }
            )
            .toBe(true);
    }

    /** 是否已有登录态（与业务代码 sessionStorage._token 一致） */
    async isLoggedIn(): Promise<boolean> {
        return !!(await this.getToken());
    }

    /** 登录表单是否已展示（兼容 hash 未切到 /login 但已弹出登录页的情况） */
    async isLoginFormVisible(): Promise<boolean> {
        return this.loginForm.isVisible().catch(() => false);
    }

    /**
     * 未登录时执行登录：优先使用当前页已出现的登录表单，否则再打开 /login。
     */
    async loginIfNeeded(username: string, password: string) {
        if (await this.isLoggedIn()) {
            await this.expectRequiredDictionaryReady();
            return;
        }

        if (!this.isOnLoginPage() && !(await this.isLoginFormVisible())) {
            const formOnCurrentPage = await this.loginForm
                .isVisible({ timeout: 5_000 })
                .catch(() => false);
            if (!formOnCurrentPage) {
                await this.goto();
            }
        }

        await expect(this.loginForm).toBeVisible({ timeout: 5_000 });
        await this.login(username, password);
        await this.expectLoginSuccess();
        await expect(this.page).not.toHaveURL(/#\/login\b/, { timeout: 5_000 });
    }

    async goto() {
        await this.page.goto('/apiAudit/index.html#/login');
        await expect(this.loginForm).toBeVisible({ timeout: 5_000 });
    }

    async fillCredentials(username: string, password: string) {
        await this.usernameInput.fill(username);
        await this.passwordInput.fill(password);

        const code = process.env.VERIFICATION_CODE;
        if (code && (await this.verificationInput.isVisible().catch(() => false))) {
            await this.verificationInput.fill(code);
        }
    }

    async submit() {
        await this.submitButton.click();
    }

    async login(username: string, password: string) {
        await this.fillCredentials(username, password);
        await this.submit();
    }

    async expectLoginSuccess(options?: { timeout?: number }) {
        const timeout = options?.timeout ?? 5_000;
        await expect.poll(async () => this.getToken(), { timeout }).not.toBeNull();
        await this.expectRequiredDictionaryReady({ timeout });
    }
}
