/**
 * 禅道登录页实体（只放定位器，无动作）。动作见同目录 auth.ts。
 * 站点：http://YOUR_ZENTAO_URL/zentao（21.7.8，禅道项目管理系统）。
 */
import type { Locator, Page } from '@playwright/test';

export const ZENTAO_BASE_URL = 'http://YOUR_ZENTAO_URL/zentao';
/** 登录页（referer 为站点首页 /zentao/ 的 base64） */
export const ZENTAO_LOGIN_URL = `${ZENTAO_BASE_URL}/user-login-L3plbnRhby8=.html`;

export class ZentaoLoginPageEntity {
    constructor(private readonly page: Page) {}

    get loginForm(): Locator {
        return this.page.locator('#loginForm');
    }

    get usernameInput(): Locator {
        return this.page.locator('#account');
    }

    get passwordInput(): Locator {
        return this.page.locator('#password');
    }

    get submitButton(): Locator {
        return this.page.locator('#submit');
    }

    /** 登录失败弹窗（zui.Modal.alert，如「您还有 N 次尝试机会。」） */
    get errorModal(): Locator {
        return this.page.locator('.modal.show .modal-body, .modal.show .modal-content').first();
    }

    /** 登录失败次数耗尽后出现的验证码区 */
    get captchaBox(): Locator {
        return this.page.locator('.captchaBox');
    }
}
