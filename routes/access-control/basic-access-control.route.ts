/**
 * 基础访问控制子路线（纯函数，可组合）：
 * 确认已登录 → 添加规则 → 停用/启用 → 告警开/关 → 关闭规则（保留不删，供人工审查）。
 * 被 basic-access-control.spec.ts（单独跑）与 access-control.spec.ts（总路线引用）共用。
 * 约定：子路线只确认登录态（未登录才补登录）；删规则只在「新开始一个测试任务」时
 * 由 ops 层幂等删建承担，本路线收尾只关不删。
 * 注意：本文件不含 test() 声明，故不被收集执行；引用方必须是 .spec.ts。
 */
import type { Page } from '@playwright/test';
import { test } from '../../fixtures';
import { ensureLoggedIn } from '../../modules/_shared/auth';
import {
    addBasicAccessControlRule,
    openBasicAccessControlTab,
    setBasicAccessControlRuleAlarm,
    setBasicAccessControlRuleEnabled,
} from '../../modules/access-control/access-control.ops';
import { PREPARED_TEMPLATE_NAME } from '../pre-test/pre-test-setup.route';

/** 子路线固定资源（统一在主路线准备模板内完成，规则名固定便于清理路线定位） */
export const BASIC_AC_ROUTE_TEMPLATE = PREPARED_TEMPLATE_NAME;
export const BASIC_AC_ROUTE_RULE = {
    name: 'e2e_route_basic_ac_rule',
    remark: '基础访问控制子路线规则',
} as const;

export async function runBasicAccessControlRoute(page: Page) {
    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step(`添加规则「${BASIC_AC_ROUTE_RULE.name}」`, async () => {
        const acPage = await addBasicAccessControlRule(page, BASIC_AC_ROUTE_TEMPLATE, BASIC_AC_ROUTE_RULE);
        await acPage.expectRuleInTable(BASIC_AC_ROUTE_RULE.name);
    });

    await test.step('停用 → 启用', async () => {
        await setBasicAccessControlRuleEnabled(page, BASIC_AC_ROUTE_TEMPLATE, BASIC_AC_ROUTE_RULE.name, false);
        await setBasicAccessControlRuleEnabled(page, BASIC_AC_ROUTE_TEMPLATE, BASIC_AC_ROUTE_RULE.name, true);
    });

    await test.step('告警开 → 告警关', async () => {
        await setBasicAccessControlRuleAlarm(page, BASIC_AC_ROUTE_TEMPLATE, BASIC_AC_ROUTE_RULE.name, true);
        await setBasicAccessControlRuleAlarm(page, BASIC_AC_ROUTE_TEMPLATE, BASIC_AC_ROUTE_RULE.name, false);
    });

    await test.step(`关闭规则「${BASIC_AC_ROUTE_RULE.name}」（保留不删，供人工审查）`, async () => {
        await setBasicAccessControlRuleEnabled(page, BASIC_AC_ROUTE_TEMPLATE, BASIC_AC_ROUTE_RULE.name, false);
        const acPage = await openBasicAccessControlTab(page, BASIC_AC_ROUTE_TEMPLATE);
        await acPage.expectRuleInTable(BASIC_AC_ROUTE_RULE.name);
    });
}
