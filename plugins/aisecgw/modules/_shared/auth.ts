/**
 * 登录模块：所有录制模块的共享前置（动作层；定位器见 login.page.ts 实体）。
 * 原始记录：raw/commons/login.ts。
 * 约定：只有主路线执行 login；子路线/子清理路线只调 ensureLoggedIn 确认登录态。
 */
import { expect, type Page } from '@playwright/test';
import { LoginPageEntity } from './login.page';

/** 当前路由是否为登录页（避免把含 login 子串的其它路由误判为登录页） */
function isLoginRoute(url: string): boolean {
    return /#\/login(?:[/?]|$)/.test(url) || /\/login(?:[/?]|$)/.test(url);
}

/** 读取登录 token；about:blank 等无 storage 权限的文档会返回 null */
async function getToken(page: Page): Promise<string | null> {
    try {
        return await page.evaluate(() => sessionStorage.getItem('_token'));
    } catch {
        return null;
    }
}

/** 敏感标签表单的规则类型依赖 _dic.labelType，登录后需等字典可用 */
async function hasRequiredDictionary(page: Page): Promise<boolean> {
    try {
        return await page.evaluate(() => {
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
async function fetchAndStoreDictionary(page: Page): Promise<boolean> {
    try {
        return await page.evaluate(async () => {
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

async function expectRequiredDictionaryReady(page: Page, timeout = 5_000) {
    await expect
        .poll(
            async () => {
                if (await hasRequiredDictionary(page)) {
                    return true;
                }
                return fetchAndStoreDictionary(page);
            },
            {
                timeout,
                intervals: [500, 1_000],
                message: '登录后数据字典 _dic.labelType 未就绪',
            }
        )
        .toBe(true);
}

export async function login(page: Page) {
    const entity = new LoginPageEntity(page);
    const username = process.env.LOGIN_USERNAME || '';
    const password = process.env.LOGIN_PASSWORD || '';

    if (await getToken(page)) {
        await expectRequiredDictionaryReady(page);
        return;
    }

    if (!isLoginRoute(page.url()) && !(await entity.loginForm.isVisible().catch(() => false))) {
        const formOnCurrentPage = await entity.loginForm
            .isVisible({ timeout: 5_000 })
            .catch(() => false);
        if (!formOnCurrentPage) {
            await page.goto('/apiAudit/index.html#/login');
        }
    }

    await expect(entity.loginForm).toBeVisible({ timeout: 5_000 });
    await entity.usernameInput.fill(username);
    await entity.passwordInput.fill(password);
    const code = process.env.VERIFICATION_CODE;
    if (code && (await entity.verificationInput.isVisible().catch(() => false))) {
        await entity.verificationInput.fill(code);
    }
    await entity.submitButton.click();
    await expect.poll(async () => getToken(page), { timeout: 5_000 }).not.toBeNull();
    await expectRequiredDictionaryReady(page);
    await expect(page).not.toHaveURL(/#\/login\b/, { timeout: 5_000 });
}

/** 子路线专用：确认登录态——已登录直接返回，未登录则补登录（不重复登录已有效的会话）。 */
export async function ensureLoggedIn(page: Page) {
    await login(page);
}
