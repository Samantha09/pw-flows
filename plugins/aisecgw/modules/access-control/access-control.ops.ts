/**
 * 访问控制子 tab 单操作（可组合）：基础访问控制 / 流量控制 规则的添加/启用/告警/删除。
 * 原始记录：raw/access-control/basic-access-control-ops.ts。
 * 供 spec 用例与 routes 测试路线复用；每个操作自包含（自行打开子 tab），路线可直接串。
 */
import type { Page } from '@playwright/test';
import type { AccessControlRuleMock } from '../../data/strategy-template-access-control.mock';
import { StrategyTemplateAccessControlPage } from '../strategy-template/pages/strategy-template-access-control.page';
import { StrategyTemplatePage } from '../strategy-template/pages/protection-setting-strategy-template.page';

/** 打开模板设置 → 访问控制 tab → 基础访问控制子 tab，返回页面对象。 */
export async function openBasicAccessControlTab(page: Page, templateName: string) {
    const templatePage = new StrategyTemplatePage(page);
    await templatePage.openTemplateSettingsByName(templateName);
    const acPage = new StrategyTemplateAccessControlPage(page);
    await acPage.switchToTab('accessControl');
    await acPage.expectLoaded();
    await acPage.waitForTableLoaded();
    return acPage;
}

/** 添加基础访问控制规则（只需规则名称，其余字段默认值）。
 *  幂等：先删同名再建（ops 层前置自愈，防上次运行残留导致新建失败）；未生效则抛错。 */
export async function addBasicAccessControlRule(
    page: Page,
    templateName: string,
    rule: AccessControlRuleMock
) {
    const acPage = await openBasicAccessControlTab(page, templateName);
    await acPage.deleteRuleIfExists(rule.name).catch(() => undefined);
    const created = await acPage.createRule('accessControl', rule);
    if (!created) {
        throw new Error(`基础访问控制规则「${rule.name}」新建未生效`);
    }
    return acPage;
}

/** 启用/停用基础访问控制规则（行内状态开关）。 */
export async function setBasicAccessControlRuleEnabled(
    page: Page,
    templateName: string,
    ruleName: string,
    enabled: boolean
) {
    const acPage = await openBasicAccessControlTab(page, templateName);
    await acPage.setEnable(ruleName, enabled);
}

/** 开/关基础访问控制规则告警（行内告警开关）。 */
export async function setBasicAccessControlRuleAlarm(
    page: Page,
    templateName: string,
    ruleName: string,
    enabled: boolean
) {
    const acPage = await openBasicAccessControlTab(page, templateName);
    await acPage.setAlarm(ruleName, enabled);
}

/** 删除基础访问控制规则（不存在则跳过）。 */
export async function deleteBasicAccessControlRule(
    page: Page,
    templateName: string,
    ruleName: string
) {
    const acPage = await openBasicAccessControlTab(page, templateName);
    if (await acPage.ruleVisible(ruleName)) {
        await acPage.deleteRule(ruleName);
    }
}

// ============ 流量控制（networkTraffic 子 tab）============

/** 打开模板设置 → 访问控制 tab → 流量控制子 tab，返回页面对象。 */
export async function openNetworkTrafficTab(page: Page, templateName: string) {
    const templatePage = new StrategyTemplatePage(page);
    await templatePage.openTemplateSettingsByName(templateName);
    const acPage = new StrategyTemplateAccessControlPage(page);
    await acPage.switchToTab('networkTraffic');
    await acPage.expectLoaded();
    await acPage.waitForTableLoaded();
    return acPage;
}

/** 添加流量控制规则（只需规则名称，其余字段默认值；限流类型默认切「延迟节流」并填请求间隔）。
 *  幂等：先删同名再建（ops 层前置自愈，防上次运行残留导致新建失败）；未生效则抛错。 */
export async function addNetworkTrafficRule(
    page: Page,
    templateName: string,
    rule: AccessControlRuleMock
) {
    const acPage = await openNetworkTrafficTab(page, templateName);
    await acPage.deleteRuleIfExists(rule.name).catch(() => undefined);
    const created = await acPage.createRule('networkTraffic', rule);
    if (!created) {
        throw new Error(`流量控制规则「${rule.name}」新建未生效`);
    }
    return acPage;
}

/** 启用/停用流量控制规则（行内状态开关）。 */
export async function setNetworkTrafficRuleEnabled(
    page: Page,
    templateName: string,
    ruleName: string,
    enabled: boolean
) {
    const acPage = await openNetworkTrafficTab(page, templateName);
    await acPage.setEnable(ruleName, enabled);
}

/** 开/关流量控制规则告警（行内告警开关）。 */
export async function setNetworkTrafficRuleAlarm(
    page: Page,
    templateName: string,
    ruleName: string,
    enabled: boolean
) {
    const acPage = await openNetworkTrafficTab(page, templateName);
    await acPage.setAlarm(ruleName, enabled);
}

/** 删除流量控制规则（不存在则跳过）。 */
export async function deleteNetworkTrafficRule(
    page: Page,
    templateName: string,
    ruleName: string
) {
    const acPage = await openNetworkTrafficTab(page, templateName);
    if (await acPage.ruleVisible(ruleName)) {
        await acPage.deleteRule(ruleName);
    }
}
