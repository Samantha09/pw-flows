/**
 * 测试前准备路线（主路线，纯函数）：
 * 登录 → 确保应用「AI安全网关自动化测试应用」存在 → 新建策略模板「AI安全网关自动化测试模板」。
 * ⚠️ 应用刻意「存在即复用、不删不建」：53.199 实测应用删除后同端口重建代理监听永不拉起，
 * 每次删建都会把端口搞死（见 PREPARED_RUN_ID 注释）；只有端口失效换 runId 漂移后才需重建。
 * 测试收尾的残留清理见 pre-test-setup-cleanup.route.ts（成对）。
 * 固定名 + 固定 runId（代理端口稳定）：供后续业务路线直接复用这套应用/模板。
 */
import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures';
import { formatAddressUrl } from '../../data/basic-protection.mock';
import { createKnowledgeBaseLLMAppMock } from '../../data/llm-application.mock';
import { login } from '../../modules/_shared/auth';
import { addApp, appCardExists, setAppProtectionEnabled } from '../../modules/application/app.ops';
import { addTemplate, expectTemplateRowExists, searchTemplateByName, setTemplateEnabled } from '../../modules/strategy-template/template.ops';

export const PREPARED_APP_NAME = 'AI安全网关自动化测试应用';
export const PREPARED_TEMPLATE_NAME = 'AI安全网关自动化测试模板';
const PREPARED_TEMPLATE_DESC = 'AI安全网关自动化测试模板（测试前准备路线创建）';
/** 固定 runId → 代理端口稳定，后续路线复用同一应用时端口不变。
 *  ⚠️ 53.199 实测：应用删除后同端口重建，代理监听不再拉起（端口被删建搞死）；
 *  若端口失效，换新 runId 让端口整体漂移，别在同端口上删建。 */
export const PREPARED_RUN_ID = 'aisecgw4';
/** 准备应用的代理地址（流量触发路线经此发流量，端口由固定 runId 派生） */
export const PREPARED_PROXY_BASE_URL = formatAddressUrl(
    createKnowledgeBaseLLMAppMock(PREPARED_RUN_ID, PREPARED_APP_NAME).basic.proxy
);

export async function runPreTestSetupRoute(page: Page) {
    await test.step('登录', async () => {
        await login(page);
    });

    await test.step(`确保应用「${PREPARED_APP_NAME}」存在（存在即复用，不删不建保端口）`, async () => {
        if (!(await appCardExists(page, PREPARED_APP_NAME))) {
            await addApp(page, PREPARED_APP_NAME, PREPARED_RUN_ID);
        }
        expect(
            await appCardExists(page, PREPARED_APP_NAME),
            `应用「${PREPARED_APP_NAME}」应存在`
        ).toBe(true);
        // 任务开始：确保应用防护开启（收尾路线会关，新一轮要开回来）
        await setAppProtectionEnabled(page, PREPARED_APP_NAME, true);
    });

    await test.step(`新建策略模板「${PREPARED_TEMPLATE_NAME}」`, async () => {
        await addTemplate(page, PREPARED_TEMPLATE_NAME, PREPARED_TEMPLATE_DESC, { recreate: true });
        await searchTemplateByName(page, PREPARED_TEMPLATE_NAME);
        await expectTemplateRowExists(page, PREPARED_TEMPLATE_NAME);
        // 任务开始：确保模板启用（收尾路线会关，新一轮要开回来）
        await setTemplateEnabled(page, PREPARED_TEMPLATE_NAME, true);
    });
}
