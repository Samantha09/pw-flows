/**
 * 访问控制 / 基础访问控制（录制整理版）：规则的 添加 → 启用/停用 → 告警 → 删除。
 * 原始记录：raw/access-control/basic-access-control-ops.ts。
 * 单操作在 access-control.ops.ts（供 routes 组合）；模板用固定名 e2e_ac_template
 * 跨运行复用（与 tests/11 一致），规则名带 runId、用例内自清理。
 */
import { test } from '../../../fixtures';
import {
    createAccessControlRunId,
    createAccessControlTempNames,
} from '../../data/strategy-template-access-control.mock';
import { StrategyTemplatePage } from '../strategy-template/pages/protection-setting-strategy-template.page';
import { login } from '../_shared/auth';
import {
    addBasicAccessControlRule,
    deleteBasicAccessControlRule,
    openBasicAccessControlTab,
    setBasicAccessControlRuleAlarm,
    setBasicAccessControlRuleEnabled,
} from './access-control.ops';

const runId = createAccessControlRunId();
const { templateName, templateDesc } = createAccessControlTempNames(runId);
const rule = {
    name: `e2e_rec_ac_rule_${runId}`,
    remark: `e2e_rec_ac_remark_${runId}`,
} as const;

test.describe('基础访问控制（录制整理版）', () => {
    test.describe.configure({ mode: 'serial', timeout: 300_000 });

    test.beforeAll(async ({ page }) => {
        await login(page);
        const templatePage = new StrategyTemplatePage(page);
        await templatePage.goto(
            process.env.LOGIN_USERNAME || '',
            process.env.LOGIN_PASSWORD || ''
        );
        await templatePage.createTemplateIfMissing(templateName, templateDesc);
        // 同名残留自愈
        await deleteBasicAccessControlRule(page, templateName, rule.name);
    });

    test('添加规则', async ({ page }) => {
        const acPage = await addBasicAccessControlRule(page, templateName, rule);
        await acPage.expectRuleInTable(rule.name);
    });

    test('启用/停用切换', async ({ page }) => {
        await setBasicAccessControlRuleEnabled(page, templateName, rule.name, false);
        await setBasicAccessControlRuleEnabled(page, templateName, rule.name, true);
    });

    test('告警开关切换', async ({ page }) => {
        await setBasicAccessControlRuleAlarm(page, templateName, rule.name, true);
        await setBasicAccessControlRuleAlarm(page, templateName, rule.name, false);
    });

    test('删除规则', async ({ page }) => {
        await deleteBasicAccessControlRule(page, templateName, rule.name);
        const acPage = await openBasicAccessControlTab(page, templateName);
        await acPage.expectRuleNotInTable(rule.name);
    });
});
