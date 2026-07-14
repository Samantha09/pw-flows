/**
 * 打开 Bug 详情页用例：打开已知的自动化测试单（#YOUR_BUG_ID）并断言标题。
 */
import { test } from '../../../fixtures';
import { openBugById } from './bug.ops';

test('禅道：打开测试单（bug #YOUR_BUG_ID）', async ({ page }) => {
    await openBugById(page, YOUR_BUG_ID, { expectTitle: '自动化测试示例标题' });
    console.log('[open-bug] 详情页已打开，浏览器保持打开');
    await page.pause();
});
