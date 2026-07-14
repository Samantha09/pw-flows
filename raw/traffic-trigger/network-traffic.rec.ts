/**
 * 原始录制（codegen）：流量控制「延迟节流」的实际触发入口。
 * 录制时间：2026-07-13。关键发现：触发流量不靠根路径 GET / Dify 对话，
 * 而是代理测试页的「访问速率测试」页（/access-rate-test/）+「开始访问速率测试」按钮。
 * 已整理为：modules/traffic/proxy-test.page.ts（定位器）+ traffic.ops.ts triggerAccessRateTest（动作），
 * 调用方：routes/traffic-trigger/basic-access-control/network-traffic.route.ts。
 */
import { test, expect } from '@playwright/test';

test.use({
  ignoreHTTPSErrors: true
});

test('test', async ({ page }) => {
  await page.goto('https://YOUR_HOST_IP:YOUR_PORT/apiAudit/index.html#/login');
  await page.getByRole('textbox', { name: '请输入账号' }).click();
  await page.getByRole('textbox', { name: '请输入账号' }).fill('示例账号');
  await page.getByRole('textbox', { name: '请输入账号' }).press('Enter');
  await page.getByRole('textbox', { name: '请输入账号' }).fill('示例账号');
  await page.getByRole('textbox', { name: '请输入账号' }).press('Tab');
  await page.getByRole('textbox', { name: '请输入密码' }).fill('Admin@1234');
  await page.getByRole('textbox', { name: '请输入密码' }).press('Enter');
  await page.getByText('业务设置').click();
  await page.getByTitle('LLM应用').click();
  const page1Promise = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'http://YOUR_HOST_IP:19664/' }).click();
  const page1 = await page1Promise;
  await page1.getByRole('link', { name: '访问速率测试' }).click();
  await page1.goto('http://YOUR_HOST_IP:19664/access-rate-test/');
  await page1.getByRole('button', { name: '开始访问速率测试' }).click();
});
