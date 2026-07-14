/**
 * 禅道登录模块（动作层；定位器见 login.page.ts 实体）。
 * 约定与 maf 一致：login 幂等（已登录直接过），ensureLoggedIn 供子流程确认登录态。
 * 凭据读环境变量 ZENTAO_ACCOUNT / ZENTAO_PASSWORD（login.env 加载）。
 * ⚠️ 禅道登录失败会消耗尝试次数（耗尽后出验证码甚至锁定），
 *    本模块不做自动重试，失败即抛错并带出错因。
 */
import { expect, type Page } from '@playwright/test';
import { ZentaoLoginPageEntity, ZENTAO_LOGIN_URL } from './pages/login.page';

/** 当前会话账号：禅道把登录账号注入 window.config.account（未登录为空串） */
async function getSessionAccount(page: Page): Promise<string | null> {
    try {
        const account = await page.evaluate(
            () => (window as unknown as { config?: { account?: string } }).config?.account
        );
        return account || null;
    } catch {
        return null;
    }
}

function isZentaoLoginRoute(url: string): boolean {
    return url.includes('/zentao/user-login');
}

export async function loginZentao(page: Page) {
    const entity = new ZentaoLoginPageEntity(page);
    const account = process.env.ZENTAO_ACCOUNT || '';
    const password = process.env.ZENTAO_PASSWORD || '';

    if (!account || !password) {
        throw new Error('未配置禅道凭据：请在 login.env 设置 ZENTAO_ACCOUNT / ZENTAO_PASSWORD');
    }

    // 已在禅道站内且会话有效 → 直接过
    if (page.url().includes('/zentao/') && !isZentaoLoginRoute(page.url())) {
        if (await getSessionAccount(page)) {
            return;
        }
    }

    await page.goto(ZENTAO_LOGIN_URL, { waitUntil: 'networkidle' });
    await expect(entity.loginForm).toBeVisible({ timeout: 8_000 });

    // 已耗尽尝试次数会要求验证码，自动化无法处理，直接报错
    if (await entity.captchaBox.isVisible().catch(() => false)) {
        throw new Error('禅道登录要求验证码（尝试次数已耗尽），请手动登录一次解除后再试');
    }

    await entity.usernameInput.click();
    await entity.usernameInput.fill(account);
    await entity.passwordInput.click();
    await entity.passwordInput.fill(password);
    await entity.submitButton.click();

    // 成功：跳离登录页；失败：弹错误提示（如「您还有 N 次尝试机会。」）
    const outcome = await Promise.race([
        page
            .waitForURL((url) => !url.href.includes('/zentao/user-login'), { timeout: 10_000 })
            .then(() => 'success' as const)
            .catch(() => null),
        entity.errorModal
            .waitFor({ state: 'visible', timeout: 10_000 })
            .then(() => 'failure' as const)
            .catch(() => null),
    ]);

    if (outcome !== 'success') {
        const message = await entity.errorModal.innerText().catch(() => '（无错误提示）');
        const captcha = await entity.captchaBox.isVisible().catch(() => false);
        throw new Error(
            `禅道登录失败：${message.replace(/\s+/g, ' ').trim()}` +
                (captcha ? '；页面已要求验证码，请手动登录解除' : '')
        );
    }

    // 确认会话账号已注入（zin 页面异步渲染，轮询等待）
    await expect
        .poll(async () => getSessionAccount(page), {
            timeout: 8_000,
            message: '登录后未读到禅道会话账号（window.config.account）',
        })
        .not.toBeNull();
}

/** 子流程专用：确认禅道登录态——已登录直接返回，未登录才补登录。 */
export async function ensureZentaoLoggedIn(page: Page) {
    await loginZentao(page);
}
