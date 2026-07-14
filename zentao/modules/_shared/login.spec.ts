/**
 * 禅道登录用例：验证凭据可用、登录后能看到用户名。
 * 注意：登录失败会消耗禅道尝试次数，凭据未确认前慎跑。
 */
import { test, expect } from '../../../fixtures';
import { loginZentao } from './auth';

test('禅道：登录', async ({ page }) => {
    await loginZentao(page);
    const account = await page.evaluate(
        () => (window as unknown as { config?: { account?: string } }).config?.account
    );
    expect(account).toBeTruthy();
});
