/**
 * 主路线（纯函数，可组合）：登录 → 测试前准备 → 各模块子路线。
 * 新模块接入 = 这里加一个 test.step 引用其子路线函数。
 * 成对清理见 main-cleanup.route.ts；重跑前先跑 main-cleanup.spec.ts。
 */
import type { Page } from '@playwright/test';
import { test } from '../fixtures';
import { login } from '../modules/_shared/auth';
import { runPreTestSetupRoute } from './pre-test/pre-test-setup.route';
import { runBasicAccessControlRoute } from './access-control/basic-access-control.route';
import { runBasicAccessControlTrafficRoute } from './traffic-trigger/basic-access-control/basic-access-control.route';
import { runNetworkTrafficTrafficRoute } from './traffic-trigger/basic-access-control/network-traffic.route';

export async function runMainRoute(page: Page) {
    await test.step('登录', async () => {
        await login(page);
    });

    await test.step('测试前准备子路线（建应用 + 建模板）', async () => {
        await runPreTestSetupRoute(page);
    });

    await test.step('访问控制：基础访问控制子路线', async () => {
        await runBasicAccessControlRoute(page);
    });

    await test.step('流量触发：基础访问控制子路线（对话流量→问答日志拦截）', async () => {
        await runBasicAccessControlTrafficRoute(page);
    });

    await test.step('流量触发：流量控制子路线（延迟节流→突发限流→审计记录）', async () => {
        await runNetworkTrafficTrafficRoute(page);
    });

    // TODO: 黑名单子路线
    // TODO: 数据脱敏子路线
    // 注：basic-protection 子路线按用户要求不纳入主路线（保留文件，单跑）
}
