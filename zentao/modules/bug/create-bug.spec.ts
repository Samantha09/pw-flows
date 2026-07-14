/**
 * 提 Bug 用例：登录 → 创建一条自动化测试 bug（模块/版本/指派人走 zentao.config.ts 默认值）。
 * ⚠️ 会在禅道真实环境创建数据。
 */
import { test } from '../../../fixtures';
import { createBug } from './bug.ops';

test('禅道：提交一条自动化测试 bug 单', async ({ page }) => {
    await createBug(page, {
        title: '自动化测试示例标题',
        steps: '[步骤]\n\n自动化框架联调验证，非真实缺陷\n\n[结果]\n\n验证提单流程可用\n\n[期望]\n\nbug 单创建成功',
    });
});
