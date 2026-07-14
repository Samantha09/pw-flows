/**
 * 原始记录：添加应用 + 删除应用（codegen 输出风格等效脚本）。
 * 说明：交互式 codegen 需人工操作浏览器，本文件按其输出风格手写还原，选择器与
 *       recordings/modules/_shared/pages/llm-application.page.ts 一致；真实录制归档后替换本文件。
 * 整理版：modules/application/app-lifecycle.spec.ts。
 * 前置：已登录（见 raw/commons/login.ts）。
 */
import { chromium } from '@playwright/test';

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();

    // —— 添加应用 ——
    await page.goto('https://YOUR_HOST_IP:YOUR_PORT/apiAudit/index.html#/llmApplication');
    await page.getByRole('tab', { name: '大模型应用' }).click();
    await page.locator('.add-card-col').filter({ hasText: '添加大模型应用' }).click();

    const modal = page.locator('.add-llm-application-modal');
    await modal.getByRole('tab', { name: '基础设置' }).waitFor();
    await modal.locator('#appName').fill('e2e_rec_app_demo');
    // 平台：点开下拉选 Dify
    await modal.locator('#appPlatformType').locator('xpath=ancestor::*[contains(@class,"ant-select")][1] .ant-select-selection').click();
    await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-dropdown-menu-item').getByText('Dify', { exact: true }).click();
    // 代理地址 / 目标地址：协议 + host + 端口
    await modal.locator('#proxyAddress').fill('YOUR_HOST_IP');
    await modal.locator('#targetAddress').fill('YOUR_HOST_IP');
    // 负载均衡：轮询
    await modal.locator('#balance').locator('xpath=ancestor::*[contains(@class,"ant-select")][1] .ant-select-selection').click();
    await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-dropdown-menu-item').getByText('轮询', { exact: true }).click();
    // 高级设置：host
    await modal.getByRole('tab', { name: '高级设置' }).click();
    await modal.locator('#host').fill('$http_host');
    // 保存
    await modal.locator('.ant-modal-footer .ant-btn-primary').click();
    await modal.waitFor({ state: 'hidden' });

    // —— 删除应用 ——
    const card = page.locator('.card-col').filter({ hasText: 'e2e_rec_app_demo' });
    await card.getByText('删除').click();
    await page.locator('.ant-modal-confirm .ant-btn-primary').click();

    await context.close();
    await browser.close();
})();
