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
  await page.getByTitle('防护设置').click();
  await page.getByTitle('策略模板').click();
  await page.getByText('策略设置').nth(1).click();
  await page.getByRole('tab', { name: '访问控制' }).click();
  await page.getByRole('button', { name: '图标: plus 添加' }).click();
  await page.getByRole('textbox', { name: '* 规则名称:' }).click();
  await page.getByRole('textbox', { name: '* 规则名称:' }).fill('测试');
  await page.getByRole('button', { name: '确 定' }).click();
  await page.getByText('业务设置').click();
  await page.getByTitle('LLM应用').click();
  const page1Promise = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'http://YOUR_HOST_IP:19664/' }).click();
  const page1 = await page1Promise;
});