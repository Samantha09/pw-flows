/**
 * 策略模板（录制整理版）：添加策略模板。
 * 原始记录：raw/strategy-template/strategy-template-add.ts。
 * 单操作已抽为 template.ops.ts（供 routes 测试路线组合），本 spec 是其用例化封装。
 */
import { test } from '../../../fixtures';
import { login } from '../_shared/auth';
import {
    addTemplate,
    deleteTemplateIfExists,
    expectTemplateRowExists,
    searchTemplateByName,
} from './template.ops';

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const templateName = `e2e_rec_template_${runId}`;
const templateDesc = `录制法演示模板 ${runId}`;

test.describe('策略模板（录制整理版）', () => {
    test.describe.configure({ mode: 'serial', timeout: 300_000 });

    test.beforeAll(async ({ page }) => {
        await login(page);
    });

    test('添加策略模板并出现在列表', async ({ page }) => {
        await addTemplate(page, templateName, templateDesc);
        await searchTemplateByName(page, templateName);
        await expectTemplateRowExists(page, templateName);
    });

    test.afterAll(async ({ page }) => {
        await deleteTemplateIfExists(page, templateName);
    });
});
