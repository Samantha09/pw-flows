import { test, expect } from '@playwright/test';

test.use({
  ignoreHTTPSErrors: true
});

test('test', async ({ page }) => {
  await page.goto('https://YOUR_HOST_IP:YOUR_PORT/apiAudit/index.html#/login');
  await page.getByRole('textbox', { name: '请输入账号' }).click();
  await page.getByRole('textbox', { name: '请输入账号' }).click();
  await page.getByRole('textbox', { name: '请输入账号' }).fill('示例账号');
  await page.getByRole('textbox', { name: '请输入账号' }).press('Enter');
  await page.getByRole('textbox', { name: '请输入账号' }).fill('示例账号');
  await page.getByRole('textbox', { name: '请输入账号' }).press('Tab');
  await page.getByRole('textbox', { name: '请输入密码' }).fill('Admin@1234');
  await page.getByRole('textbox', { name: '请输入密码' }).press('Enter');
  await page.getByTitle('主体分析').click();
  await page.getByTitle('业务设置').click();
  await page.getByTitle('LLM应用').click();
  const page1Promise = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'http://YOUR_HOST_IP:19664/' }).click();
  const page1 = await page1Promise;
  await page.getByTitle('实时防护').click();
  await page.getByTitle('风险告警').click();
  await page.getByTitle('安全审计').click();
  await page.getByRole('tab', { name: '全部' }).click();
});