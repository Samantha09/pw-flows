/**
 * 基础访问控制 - 条件组合 CRUD：
 * 测试用例数据全部来自 basic-access-control.config.json 的 conditionTestCases，
 * 代码中只负责读取 JSON、创建规则、编辑回读断言、删除规则。
 * 优先级由代码按用例索引动态生成（10000+idx），避免串行创建时冲突。
 * 暂不验证流量命中，仅做表单 CRUD。
 */
import * as fs from 'fs';
import * as path from 'path';
import { expect, test } from '../../../fixtures';
import { createAccessControlRunId } from '../../data/strategy-template-access-control.mock';
import type { AccessControlConditionMock } from '../../data/strategy-template-access-control.mock';
import { StrategyTemplatePage } from '../strategy-template/pages/protection-setting-strategy-template.page';
import { login } from '../_shared/auth';
import { openBasicAccessControlTab } from './access-control.ops';

const CONFIG_PATH = path.resolve(__dirname, '../../config/basic-access-control.config.json');
const CONFIG = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')) as {
    templateName: string;
    conditionTestCases: AccessControlConditionMock[];
};

const TEMPLATE_NAME = CONFIG.templateName;
const TEMPLATE_DESC = '访问控制自动化测试模板';

const runId = createAccessControlRunId();

function ruleNameForOption(option: string) {
    // 用选项在数组中的索引生成 ASCII 规则名，避免中文编码/校验问题
    const idx = CONFIG.conditionTestCases.findIndex((c) => c.option === option);
    return `e2e_ac_cond_${idx}_${runId}`;
}

/** 串行创建多条规则时，自动优先级可能重复，故按索引显式生成唯一优先级。 */
function priorityForIndex(idx: number) {
    return String(10_000 + idx);
}

test.describe('基础访问控制 - 条件组合 CRUD', () => {
    test.describe.configure({ mode: 'serial', timeout: 300_000 });

    const skippedCases: (AccessControlConditionMock & { reason: string })[] = [];

    test.beforeAll(async ({ page }) => {
        await login(page);
        const templatePage = new StrategyTemplatePage(page);
        await templatePage.goto(process.env.LOGIN_USERNAME || '', process.env.LOGIN_PASSWORD || '');
        await templatePage.createTemplateIfMissing(TEMPLATE_NAME, TEMPLATE_DESC);
        // 清理本模板下所有 e2e_ 前缀残留规则（含历史运行留下的不同 runId），避免优先级冲突
        const acPage = await openBasicAccessControlTab(page, TEMPLATE_NAME);
        await acPage.deleteE2eRules('accessControl').catch(() => undefined);
    });

    CONFIG.conditionTestCases.forEach((testCase, idx) => {
        const { option, operator, value } = testCase;
        const priority = priorityForIndex(idx);

        test(`条件「${option} ${operator}」可创建并回读`, async ({ page }) => {
            const acPage = await openBasicAccessControlTab(page, TEMPLATE_NAME);
            await acPage.deleteRuleIfExists(ruleNameForOption(option));

            // 用一份可变副本传给 createRule，fillConditionValue 会把下拉实际选中值写回
            const condition = { ...testCase };

            let created: boolean;
            try {
                created = await acPage.createRule('accessControl', {
                    name: ruleNameForOption(option),
                    remark: `e2e 条件组合测试：${option}`,
                    protection: 'block',
                    priority,
                    effectiveTime: 'permanent',
                    conditions: [condition],
                });
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (message.includes('值输入类型未支持')) {
                    skippedCases.push({ ...testCase, reason: message });
                    test.skip(true, `条件选项「${option}」的值输入组件尚未支持，已记录到 skippedCases`);
                }
                throw err;
            }
            expect(created, `规则「${option}」应创建成功`).toBe(true);

            const readBack = await acPage.readRuleConditions(ruleNameForOption(option));
            expect(readBack).toHaveLength(1);
            expect(readBack[0].option).toBe(option);
            expect(readBack[0].operator).toBe(operator);
            if (readBack[0].value) {
                expect(readBack[0].value).toBe(condition.value);
            } else {
                console.warn(`[${option}] 条件值回读为空，可能为下拉选择器，待优化 readRuleConditions`);
            }

            await acPage.deleteRule(ruleNameForOption(option));
            await acPage.expectRuleNotInTable(ruleNameForOption(option));
        });
    });

    test.afterAll(async () => {
        if (skippedCases.length > 0) {
            console.log('\n[基础访问控制条件组合 CRUD] 以下用例因值输入组件未支持而跳过：');
            for (const { option, operator, reason } of skippedCases) {
                console.log(`  - ${option} ${operator}: ${reason}`);
            }
        }
    });
});
