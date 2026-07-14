/**
 * 原始记录：访问控制 / 基础访问控制 —— 规则的添加/启用/告警/删除（codegen 输出风格等效脚本）。
 * 说明：交互式 codegen 需人工操作浏览器，本文件按其输出风格手写还原，选择器与
 *       recordings/modules/strategy-template/pages/strategy-template-access-control.page.ts 一致；真实录制归档后替换本文件。
 * 整理版：modules/access-control/access-control.ops.ts + basic-access-control.spec.ts。
 * 前置：已登录（见 raw/commons/login.ts），且已存在策略模板 e2e_ac_template。
 */
import { chromium } from '@playwright/test';

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();

    // 打开模板设置 → 访问控制 tab → 基础访问控制子 tab
    await page.goto('https://YOUR_HOST_IP:YOUR_PORT/apiAudit/index.html#/protectionSetting/strategyTemplate');
    await page.locator('tr.ant-table-row').filter({ hasText: 'e2e_ac_template' }).getByText('设置').click();
    await page.locator('.ant-tabs-tab').filter({ hasText: '访问控制' }).first().click();
    const root = page.locator('.ant-tabs-tabpane-active .t-common-box');
    await root.locator('.t-page-tab .ant-tabs-tab').filter({ hasText: '基础访问控制' }).first().click();

    // —— 添加规则（只需填「规则名称」，其余字段默认值可存）——
    await root.getByRole('button', { name: '添加' }).click();
    const modal = page.locator('.control-add-form .ant-modal-content');
    await modal.locator('input').first().fill('e2e_rec_ac_rule_demo'); // 规则名称
    await modal.locator('.ant-modal-footer .ant-btn-primary').click();
    await modal.waitFor({ state: 'hidden' });

    const row = root.locator('tr.ant-table-row').filter({ hasText: 'e2e_rec_ac_rule_demo' });

    // —— 启用/停用：行内状态开关 ——
    await row.locator('.ant-switch').nth(0).click();
    await row.locator('.ant-switch').nth(0).click();

    // —— 告警开关：行内第二个开关 ——
    await row.locator('.ant-switch').nth(1).click();
    await row.locator('.ant-switch').nth(1).click();

    // —— 删除规则 ——
    await row.getByText('删除').click();
    await page.locator('.ant-modal-confirm .ant-btn-primary').click();

    await context.close();
    await browser.close();
})();
