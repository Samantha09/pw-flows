/**
 * 登录页实体（只放定位器，无动作）。动作见同目录 auth.ts。
 * 与 @secsmart/login 默认表单字段一致（#userName / #userPwd / .login-button）。
 */
import type { Locator, Page } from '@playwright/test';

export class LoginPageEntity {
    constructor(private readonly page: Page) {}

    get loginForm(): Locator {
        return this.page.locator('.t-login-form');
    }

    get usernameInput(): Locator {
        return this.page.locator('#userName');
    }

    get passwordInput(): Locator {
        return this.page.locator('#userPwd');
    }

    get submitButton(): Locator {
        return this.page.locator('button.login-button');
    }

    get verificationInput(): Locator {
        return this.page.locator('#verificationCode');
    }
}
