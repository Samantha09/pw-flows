/**
 * 应用管理（录制整理版）：添加应用 → 删除应用。
 * 原始记录：raw/application/application-add-delete.ts。
 * 单操作已抽为 app.ops.ts（供 routes 测试路线组合），本 spec 是其用例化封装。
 */
import { expect } from '@playwright/test';
import { test } from '../../../fixtures';
import { LLMApplicationPage } from '../_shared/pages/llm-application.page';
import { login } from '../_shared/auth';
import { addApp, appCardExists, deleteAppIfExists } from './app.ops';

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const appName = `e2e_rec_app_${runId}`;

test.describe('应用管理（录制整理版）', () => {
    test.describe.configure({ mode: 'serial', timeout: 300_000 });

    test.beforeAll(async ({ page }) => {
        await login(page);
    });

    test('添加应用', async ({ page }) => {
        await deleteAppIfExists(page, appName); // 同名残留自愈
        await addApp(page, appName, runId);
        expect(
            await appCardExists(page, appName),
            `应用「${appName}」应出现在卡片视图`
        ).toBe(true);
    });

    test('删除应用', async ({ page }) => {
        await deleteAppIfExists(page, appName);
        await new LLMApplicationPage(page).expectAppAbsentAcrossPages(appName);
    });
});
