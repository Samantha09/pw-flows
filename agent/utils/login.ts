/**
 * 通用登录辅助：通过 DOM 特征自动识别登录表单并提交。
 * 不依赖任何预置 page entity，适用于 Agent 自主探索阶段。
 */
import { expect, type Page } from '@playwright/test';
import type { LoginEnv } from '../state';

const USERNAME_SELECTORS = [
    'input#userName',
    'input#username',
    'input[name="username"]',
    'input[name="userName"]',
    'input[type="text"]',
    'input[placeholder*="用户名" i]',
    'input[placeholder*="账号" i]',
    'input[placeholder*="user" i]',
];

const PASSWORD_SELECTORS = [
    'input#userPwd',
    'input#password',
    'input[name="password"]',
    'input[name="userPwd"]',
    'input[type="password"]',
];

const SUBMIT_SELECTORS = [
    'button.login-button',
    'button[type="submit"]',
    'button:has-text("登录")',
    'button:has-text("Login")',
    'input[type="submit"]',
];

async function findVisibleLocator(
    page: Page,
    selectors: string[],
    timeout = 15_000
): Promise<import('@playwright/test').Locator | undefined> {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        for (const selector of selectors) {
            const locator = page.locator(selector).first();
            const visible = await locator.isVisible().catch(() => false);
            if (visible) return locator;
        }
        await page.waitForTimeout(300);
    }
    return undefined;
}

async function isLoggedIn(page: Page): Promise<boolean> {
    return page.evaluate(() => {
        try {
            return !!sessionStorage.getItem('_token');
        } catch {
            return false;
        }
    });
}

export async function performLogin(page: Page, env: LoginEnv): Promise<void> {
    if (await isLoggedIn(page)) {
        return;
    }

    const username = await findVisibleLocator(page, USERNAME_SELECTORS);
    const password = await findVisibleLocator(page, PASSWORD_SELECTORS);
    const submit = await findVisibleLocator(page, SUBMIT_SELECTORS);

    if (!username || !password || !submit) {
        const url = page.url();
        const title = await page.title().catch(() => '');
        throw new Error(
            `未在当前页面识别到登录表单（用户名/密码/提交按钮）。当前页面：${url}，标题：${title}`
        );
    }

    await username.fill(env.username);
    await password.fill(env.password);

    // 兼容需要验证码的环境：如果存在可见验证码输入框，尝试读取 VERIFICATION_CODE 环境变量
    const codeInput = await findVisibleLocator(page, [
        'input#verificationCode',
        'input[name="verificationCode"]',
        'input[placeholder*="验证码" i]',
    ]);
    const code = process.env.VERIFICATION_CODE;
    if (codeInput && code) {
        await codeInput.fill(code);
    }

    // 部分应用在登录成功后会自动跳转到首页，等待该导航完成，避免后续 goto 覆盖未完成的跳转。
    await Promise.all([
        page.waitForURL((url) => !url.toString().includes('/login'), { timeout: 60_000 }).catch(() => undefined),
        submit.click(),
    ]);

    await expect
        .poll(() => isLoggedIn(page), {
            timeout: 60_000,
            message: '登录后未在 sessionStorage 中检测到 _token',
        })
        .toBe(true);
}

export { isLoggedIn };

/**
 * 表单探测登录（chat 链路注入用，spec 2026-10-20 session-target-url §2.1）：
 * 页面有可见密码框才执行 performLogin；无表单（外站/已登录落地页）直接跳过，
 * 不再以「未识别到登录表单」报错——目标站点由对话决定，外站无表单是常态。
 * 已登录（sessionStorage 有 _token）时 performLogin 自身会早退，这里不再重复判。
 */
export async function loginIfFormPresent(page: Page, env: LoginEnv): Promise<void> {
    const password = page.locator(PASSWORD_SELECTORS.join(',')).first();
    const hasForm = await password
        .waitFor({ state: 'visible', timeout: 3_000 })
        .then(() => true)
        .catch(() => false);
    if (!hasForm) return;
    await performLogin(page, env);
}
