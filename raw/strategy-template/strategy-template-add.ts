/**
 * 原始记录：添加策略模板（codegen 输出风格等效脚本）。
 * 说明：交互式 codegen 需人工操作浏览器，本文件按其输出风格手写还原，选择器与
 *       recordings/modules/strategy-template/pages/protection-setting-strategy-template.page.ts 一致；真实录制归档后替换本文件。
 * 整理版：modules/strategy-template/add-template.spec.ts。
 * 前置：已登录（见 raw/commons/login.ts）。
 */
import { chromium } from '@playwright/test';

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();

    await page.goto('https://YOUR_HOST_IP:YOUR_PORT/apiAudit/index.html#/protectionSetting/strategyTemplate');
    await page.getByRole('button', { name: /新建|添加/ }).first().click();
    const modal = page.locator('.ant-modal-content').filter({ hasText: /新建|添加/ }).first();
    await modal.locator('#name').fill('e2e_rec_template_demo');
    await modal.locator('#description').fill('录制法演示模板');
    await modal.locator('.ant-modal-footer .ant-btn-primary').click();
    // 成功 toast + 列表搜索回查
    await page.getByPlaceholder(/搜索|名称/).fill('e2e_rec_template_demo');

    await context.close();
    await browser.close();
})();
