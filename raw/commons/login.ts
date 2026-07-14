/**
 * 原始记录：登录操作（codegen 输出风格等效脚本）。
 * 说明：交互式 codegen 需人工操作浏览器，本文件按其输出风格手写还原，选择器与
 *       recordings/modules/_shared/pages/login.page.ts 一致；真实录制归档后替换本文件。
 * 整理版：modules/_shared/auth.ts（各模块复用，不单独成用例）。
 */
import { chromium } from '@playwright/test';

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();

    await page.goto('https://YOUR_HOST_IP:YOUR_PORT/apiAudit/index.html#/login');
    await page.locator('#userName').fill('<LOGIN_USERNAME>');
    await page.locator('#userPwd').fill('<LOGIN_PASSWORD>');
    // 如页面出现验证码输入框，环境变量 VERIFICATION_CODE 提供
    // await page.locator('#verificationCode').fill('<VERIFICATION_CODE>');
    await page.locator('button.login-button').click();
    // 登录成功标志：sessionStorage._token 出现、路由离开 #/login

    await context.close();
    await browser.close();
})();
