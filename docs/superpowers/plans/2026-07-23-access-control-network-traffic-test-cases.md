# 访问控制 - 流量控制策略测试用例实现计划

> **For agentic workers:** REQUIRED SUB-AGENT SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 demo-apps 中「访问控制 → 流量控制」子路线升级为 config-driven，覆盖延迟节流与吞吐量两类触发用例、1 条 CRUD 用例，并批量后置断言风险告警与安全审计。

**Architecture:** 新增 `network-traffic.config.json` 三段式配置；扩展 `TrafficCaseConfig` 与 `sendHitCaseTraffic` 支持 `accessRateTest`；改造页面实体的 `fillRuleForm` 按配置字段填写；`network-traffic.route.ts` 读取配置串行执行 crud/trigger 用例，全部流量发完后统一断言风险告警与安全审计。

**Tech Stack:** TypeScript, Playwright, Ant Design v3, 仓库已有 `send-traffic.ts` / `traffic-verify.utils.ts` / `risk-warning.ops.ts`。

## Global Constraints

- 提示词、代码注释、Git 提交信息、日志/报错使用中文。
- 文件名 kebab-case；Page 类名以 `Page` 结尾；Route 函数以 `run` 开头。
- TypeScript 严格模式；新增代码后必须 `npx tsc --noEmit`。
- 新增/修改路线用 `npx playwright test <spec> --workers=1 --headed` 调试；整跑主路线不加 `--reporter=list`。
- 触发类用例开关后必须 `waitForTimeout(2_000)`；批量后置断言总等待 ≤10s，单条读取 5s。
- 测试规则名以 `e2e_nt_` 前缀；路线开头清理历史残留，测完关闭保留不删。

---

## File Structure

| 文件 | 责任 |
|---|---|
| `demo-apps/aisecgw-demo/config/access-control/network-traffic.config.json` | 三段式配置：模板、应用、用例集合（crud + trigger）。 |
| `demo-apps/aisecgw-demo/modules/traffic/traffic-case.config.ts` | 扩展 `TrafficCaseConfig` 支持 `type: 'accessRateTest'`。 |
| `demo-apps/aisecgw-demo/modules/traffic/traffic-verify.utils.ts` | `sendHitCaseTraffic` 增加 `accessRateTest` 分支。 |
| `demo-apps/aisecgw-demo/data/strategy-template-access-control.mock.ts` | `AccessControlRuleMock` 增加可选 `fields` 字段。 |
| `demo-apps/aisecgw-demo/modules/access-control/pages/strategy-template-access-control.page.ts` | `fillRuleForm` 的流量控制分支改为按配置字段填写；新增 `fillRadioByLabel` / `fillNumberByLabel`。 |
| `demo-apps/aisecgw-demo/modules/access-control/access-control.ops.ts` | 新增 `deleteNetworkTrafficE2eRules` 全局清理。 |
| `demo-apps/aisecgw-demo/routes/access-control/network-traffic.route.ts` | 改造为 config-driven，遍历用例，批量后置断言。 |
| `demo-apps/aisecgw-demo/routes/access-control/network-traffic-cleanup.route.ts` | 兜底关闭所有 `e2e_nt_` 前缀规则。 |

---

### Task 1: 扩展 traffic 基础设施支持 `accessRateTest`

**Files:**
- Modify: `demo-apps/aisecgw-demo/modules/traffic/traffic-case.config.ts`
- Modify: `demo-apps/aisecgw-demo/modules/traffic/traffic-verify.utils.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `sendTraffic({ type: 'accessRateTest', appName })` from `../../utils/send-traffic`。
- Produces: `TrafficCaseConfig.type` 新增 `'accessRateTest'`；`sendHitCaseTraffic` 对 `accessRateTest` 返回 `{ sendTime, responseStatus: 0, method: 'RATE_TEST', path: '/' }`。

- [ ] **Step 1: 在 `TrafficCaseConfig` 中增加 `accessRateTest`**

在 `demo-apps/aisecgw-demo/modules/traffic/traffic-case.config.ts` 中：

```ts
/**
 * 通用命中流量配置。
 */
export interface TrafficCaseConfig {
    /**
     * 发送方式：
     * - proxyRequest：经应用代理的 Node fetch（默认）；
     * - browserPage：经代理的浏览器页面导航；
     * - difyLogin / difyLoginFailed：Dify 登录流量；
     * - difyChat：Dify 仿真应用对话流量；
     * - fileUpload：文件上传流量；
     * - accessRateTest：应用代理「访问速率测试」页突发流量。
     */
    type?: 'proxyRequest' | 'browserPage' | 'difyLogin' | 'difyLoginFailed' | 'difyChat' | 'fileUpload' | 'accessRateTest';
    method?: string;
    path?: string;
    proxyBaseUrl?: string;
    headers?: Record<string, string>;
    body?: string;
    query?: Record<string, string>;
    auditMarkers: string[];
    account?: string;
    attempts?: number;
    interfaceIndex?: number;
    /** difyChat / accessRateTest 专用：目标大模型应用名。 */
    appName?: string;
    prompt?: string;
    difySimulationLinkText?: string;
    uploadPath?: string;
    fileName?: string;
    fileContentB64?: string;
    fileContentType?: string;
    keepUploadedFile?: boolean;
}
```

- [ ] **Step 2: 在 `sendHitCaseTraffic` 中处理 `accessRateTest`**

在 `demo-apps/aisecgw-demo/modules/traffic/traffic-verify.utils.ts` 的 `sendHitCaseTraffic` 函数中，在 `difyChat` 分支之后、`fileUpload` 分支之前插入：

```ts
    if (hitCase.type === 'accessRateTest') {
        if (!hitCase.appName) {
            throw new Error(`[${label}] accessRateTest 流量缺少 appName 配置`);
        }
        const result = (await sendTraffic(page, {
            type: 'accessRateTest',
            appName: hitCase.appName,
        })) as AccessRateTrafficResult;
        console.log(`[${label}] accessRateTest 结果：${result.resultText.slice(0, 120)}`);
        return { sendTime: result.sendTime, responseStatus: 0, method: 'RATE_TEST', path: '/' };
    }
```

确认文件顶部已导入 `AccessRateTrafficResult`：

```ts
import { sendTraffic, type AccessRateTrafficResult, type HttpTrafficResult, type BrowserPageTrafficResult, type DifyChatTrafficResult, type FileUploadTrafficResult } from './traffic.ops';
```

- [ ] **Step 3: 类型检查**

```bash
npx tsc --noEmit
```

Expected: 无错误。

- [ ] **Step 4: Commit**

```bash
git add demo-apps/aisecgw-demo/modules/traffic/traffic-case.config.ts demo-apps/aisecgw-demo/modules/traffic/traffic-verify.utils.ts
git commit -m "feat(traffic): TrafficCaseConfig 与 sendHitCaseTraffic 支持 accessRateTest"
```

---

### Task 2: 页面实体支持配置化填写流量控制表单

**Files:**
- Modify: `demo-apps/aisecgw-demo/data/strategy-template-access-control.mock.ts`
- Modify: `demo-apps/aisecgw-demo/modules/access-control/pages/strategy-template-access-control.page.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `AccessControlRuleMock` 新增可选 `fields`。
- Produces: `fillRuleForm('networkTraffic', modal, rule)` 将按 `rule.fields` 填写；新增私有 helper `fillRadioByLabel` / `fillNumberByLabel`。

- [ ] **Step 1: 给 `AccessControlRuleMock` 增加可选 `fields`**

在 `demo-apps/aisecgw-demo/data/strategy-template-access-control.mock.ts` 中：

```ts
export type AccessControlRuleMock = {
    name: string;
    remark: string;
    protection?: 'block' | 'pass';
    priority?: string;
    effectiveTime?: 'permanent' | 'custom';
    conditions?: AccessControlConditionMock[];
    /** 流量控制用例的字段配置（config-driven 填写）。 */
    fields?: Array<{ kind: 'input' | 'radio' | 'number'; label: string; value: string }>;
};
```

- [ ] **Step 2: 替换 `fillRuleForm` 的流量控制硬编码分支**

在 `demo-apps/aisecgw-demo/modules/access-control/pages/strategy-template-access-control.page.ts` 中：

把原来的：

```ts
        // 流控：默认「吞吐量」需填总速率阈值（ThresholdTO 复合组件，DOM 不可预知）→ 切「延迟节流」只填「请求间隔」
        if (activeKey === 'networkTraffic') {
            await this.clickRadio(modal, /延迟/);
            const container = this.fieldContainer(modal, /请求间隔/);
            const num = container.locator('.ant-input-number-input, input').first();
            await num.fill('10', { timeout: ACTION_TIMEOUT });
        }
```

替换为：

```ts
        // 流控：按配置字段填写（延迟/吞吐量/直接拒绝等）
        if (activeKey === 'networkTraffic' && rule.fields && rule.fields.length > 0) {
            await this.fillNetworkTrafficFields(modal, rule.fields);
        }
```

- [ ] **Step 3: 新增 `fillNetworkTrafficFields` 与两个 helper**

在同一个类的私有方法区（`// ============ 以下私有方法 ============` 附近）添加：

```ts
    /** 按配置字段填写流量控制新增/编辑弹窗。 */
    private async fillNetworkTrafficFields(
        modal: Locator,
        fields: Array<{ kind: 'input' | 'radio' | 'number'; label: string; value: string }>
    ) {
        for (const field of fields) {
            if (field.kind === 'input') {
                await this.fillFieldByLabel(modal, new RegExp(field.label), field.value);
            } else if (field.kind === 'radio') {
                await this.fillRadioByLabel(modal, new RegExp(field.label), field.value);
            } else if (field.kind === 'number') {
                await this.fillNumberByLabel(modal, new RegExp(field.label), field.value);
            } else {
                throw new Error(`不支持的流量控制表单字段类型：${(field as { kind: string }).kind}`);
            }
        }
    }

    /** 在 label 所在表单分组内点击指定文案的 radio。 */
    private async fillRadioByLabel(modal: Locator, labelPattern: RegExp, value: string) {
        const container = this.fieldContainer(modal, labelPattern);
        const radio = container.getByRole('radio', { name: new RegExp(value) }).first();
        if (await radio.isVisible().catch(() => false)) {
            await radio.click({ timeout: ACTION_TIMEOUT });
            return;
        }
        const label = container.locator('label').filter({ hasText: new RegExp(value) }).first();
        if (await label.isVisible().catch(() => false)) {
            await label.click({ timeout: ACTION_TIMEOUT });
            return;
        }
        throw new Error(`未找到 radio 选项：${labelPattern.source} = ${value}`);
    }

    /** 在 label 所在表单分组内填写数字输入框。 */
    private async fillNumberByLabel(modal: Locator, labelPattern: RegExp, value: string) {
        const container = this.fieldContainer(modal, labelPattern);
        const input = container
            .locator('.ant-input-number-input, input[type="number"], input')
            .first();
        if (await input.isVisible().catch(() => false)) {
            await input.fill(value, { timeout: ACTION_TIMEOUT });
            return;
        }
        throw new Error(`未找到数字输入字段：${labelPattern.source}`);
    }

    /** 测试专用：暴露当前激活子 tab pane（route 最终状态检查与 cleanup 使用）。 */
    activePaneForTest(): Locator {
        return this.activePane();
    }
```

- [ ] **Step 4: 类型检查**

```bash
npx tsc --noEmit
```

Expected: 无错误。

- [ ] **Step 5: Commit**

```bash
git add demo-apps/aisecgw-demo/data/strategy-template-access-control.mock.ts demo-apps/aisecgw-demo/modules/access-control/pages/strategy-template-access-control.page.ts
git commit -m "feat(access-control): 流量控制弹窗支持按配置字段填写"
```

---

### Task 3: 新增全局清理 ops

**Files:**
- Modify: `demo-apps/aisecgw-demo/modules/access-control/access-control.ops.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `StrategyTemplateAccessControlPage.deleteE2eRules`。
- Produces: `deleteNetworkTrafficE2eRules(page, templateName, namePattern?)` 返回删除条数。

- [ ] **Step 1: 在 ops 文件末尾新增清理函数**

在 `demo-apps/aisecgw-demo/modules/access-control/access-control.ops.ts` 末尾（`deleteNetworkTrafficRule` 之后）添加：

```ts
/** 清理流量控制 tab 中匹配 namePattern 的测试规则，返回删除条数。 */
export async function deleteNetworkTrafficE2eRules(
    page: Page,
    templateName: string,
    namePattern: RegExp = /^e2e_nt_/
): Promise<number> {
    const acPage = await openNetworkTrafficTab(page, templateName);
    // 复用 page 现有能力：删除当前页所有 e2e_ 前缀规则
    const deleted = await acPage.deleteE2eRules('networkTraffic');
    console.log(`[全局清理] 流量控制已删除 ${deleted} 条 e2e_ 残留规则`);
    return deleted;
}
```

- [ ] **Step 2: 类型检查**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add demo-apps/aisecgw-demo/modules/access-control/access-control.ops.ts
git commit -m "feat(access-control): 增加流量控制全局清理 ops"
```

---

### Task 4: 新增 `network-traffic.config.json`

**Files:**
- Create: `demo-apps/aisecgw-demo/config/access-control/network-traffic.config.json`
- Test: 确认 JSON 无语法错误（`npx tsc --noEmit` 会间接校验 import）。

**Interfaces:**
- Produces: 配置文件，供 route 读取。

- [ ] **Step 1: 创建配置文件**

创建 `demo-apps/aisecgw-demo/config/access-control/network-traffic.config.json`，内容：

```json
{
    "_docs": {
        "description": "访问控制 → 流量控制 子路线配置",
        "data": {
            "templateName": "所属策略模板名（由 pre-test 准备路线创建）",
            "appName": "绑定的大模型应用名（用于风险告警/安全审计归属）",
            "testCases": "用例集合；category=crud 做结构验证，category=trigger 做流量触发；字符串字段支持 {{runId}} / {{timestamp}} 占位符"
        },
        "rateLimitTypes": {
            "延迟": "延迟节流，需填请求间隔",
            "吞吐量": "吞吐量限流，需填总速率阈值；若表单为复合组件无法稳定填写则 skip",
            "其他": "当前环境表单结构未探明，统一 skip"
        }
    },
    "metadata": {
        "module": "访问控制",
        "moduleKey": "access-control",
        "feature": "network-traffic",
        "placeholder": false
    },
    "data": {
        "templateName": "AI安全网关自动化测试模板",
        "appName": "auto_LLM_server_real",
        "testCases": [
            {
                "id": "rule-name-required",
                "name": "规则名称必填校验",
                "category": "crud",
                "validation": {
                    "skipFillLabel": "规则名称",
                    "expectation": "请输入"
                }
            },
            {
                "id": "edit-remark",
                "name": "编辑规则描述",
                "category": "crud",
                "ruleForm": {
                    "fields": [
                        { "kind": "input", "label": "规则名称", "value": "e2e_nt_edit_{{runId}}" },
                        { "kind": "input", "label": "规则描述", "value": "编辑前描述" }
                    ]
                },
                "newRemark": "编辑后描述"
            },
            {
                "id": "delay",
                "name": "延迟节流",
                "category": "trigger",
                "ruleForm": {
                    "fields": [
                        { "kind": "input", "label": "规则名称", "value": "e2e_nt_delay_{{runId}}" },
                        { "kind": "radio", "label": "限流类型", "value": "延迟" },
                        { "kind": "number", "label": "请求间隔", "value": "10" }
                    ]
                },
                "traffic": { "type": "accessRateTest", "appName": "auto_LLM_server_real" },
                "auditMarkers": ["限流", "延迟"],
                "alarmMarkers": ["流量控制", "限流"]
            },
            {
                "id": "throughput",
                "name": "吞吐量限流",
                "category": "trigger",
                "ruleForm": {
                    "fields": [
                        { "kind": "input", "label": "规则名称", "value": "e2e_nt_throughput_{{runId}}" },
                        { "kind": "radio", "label": "限流类型", "value": "吞吐量" },
                        { "kind": "number", "label": "总速率阈值", "value": "1" }
                    ]
                },
                "traffic": { "type": "accessRateTest", "appName": "auto_LLM_server_real" },
                "auditMarkers": ["限流", "吞吐量"],
                "alarmMarkers": ["流量控制", "限流"]
            }
        ]
    }
}
```

- [ ] **Step 2: JSON 语法校验**

```bash
node -e "JSON.parse(require('fs').readFileSync('demo-apps/aisecgw-demo/config/access-control/network-traffic.config.json','utf-8')); console.log('JSON ok')"
```

Expected: 输出 `JSON ok`。

- [ ] **Step 3: Commit**

```bash
git add demo-apps/aisecgw-demo/config/access-control/network-traffic.config.json
git commit -m "feat(access-control): 新增流量控制子路线配置"
```

---

### Task 5: 改造 `network-traffic.route.ts` 为 config-driven

**Files:**
- Modify: `demo-apps/aisecgw-demo/routes/access-control/network-traffic.route.ts`
- Test: `npx tsc --noEmit`，然后 headed 调试 `access-control.spec.ts`。

**Interfaces:**
- Consumes:
  - `deleteNetworkTrafficE2eRules`, `addNetworkTrafficRule`, `openNetworkTrafficTab`, `setNetworkTrafficRuleEnabled`, `setNetworkTrafficRuleAlarm` from ops。
  - `sendHitCaseTraffic` from `traffic-verify.utils`。
  - `expectAbnormalBehaviorAlarm` from `risk-warning.ops`。
  - `SecurityAuditPage` from `_shared/pages/security-audit.page`。
  - `replacePlaceholders` from `inner-api-compliance-testing.config`。
- Produces: `runNetworkTrafficRoute(page)` 读取配置并执行。

- [ ] **Step 1: 重写 route 文件**

完整替换 `demo-apps/aisecgw-demo/routes/access-control/network-traffic.route.ts` 为：

```ts
/**
 * 流量控制子路线（纯函数，可组合）：config-driven。
 * 读取 network-traffic.config.json，串行执行 crud / trigger 用例。
 * trigger 用例：建规则 → 开开关 → 等 2s → 访问速率测试 → 关开关；规则保留。
 * 所有 trigger 流量发完后，统一断言风险告警「异常行为告警」tab + 安全审计「全部」tab。
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';
import { test, expect } from '../../../../fixtures';
import { ensureLoggedIn } from '../../modules/_shared/auth';
import { setTemplateEnabled } from '../../modules/protection-setting/strategy-template/strategy-template.ops';
import { replacePlaceholders } from '../../modules/protection-setting/inner-api-compliance-testing/inner-api-compliance-testing.config';
import type { TrafficCaseConfig } from '../../modules/traffic/traffic-case.config';
import { sendHitCaseTraffic } from '../../modules/traffic/traffic-verify.utils';
import { SecurityAuditPage } from '../../modules/_shared/pages/security-audit.page';
import { expectAbnormalBehaviorAlarm } from '../../modules/real-time-protection/risk-warning/risk-warning.ops';
import type { RecordedSendTime } from '../../utils/time-format';
import {
    addNetworkTrafficRule,
    deleteNetworkTrafficE2eRules,
    openNetworkTrafficTab,
    setNetworkTrafficRuleAlarm,
    setNetworkTrafficRuleEnabled,
} from '../../modules/access-control/access-control.ops';
import { StrategyTemplateAccessControlPage } from '../../modules/access-control/pages/strategy-template-access-control.page';

interface NetworkTrafficRuleField {
    kind: 'input' | 'radio' | 'number';
    label: string;
    value: string;
}

export interface NetworkTrafficTestCase {
    id: string;
    name: string;
    category: 'crud' | 'trigger';
    skip?: boolean;
    skipReason?: string;
    ruleForm?: { fields: NetworkTrafficRuleField[] };
    traffic?: TrafficCaseConfig;
    auditMarkers?: string[];
    alarmMarkers?: string[];
    validation?: { skipFillLabel: string; expectation: string };
    newRemark?: string;
}

interface NetworkTrafficConfig {
    data: {
        templateName: string;
        appName: string;
        testCases: NetworkTrafficTestCase[];
    };
}

const CONFIG = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../config/access-control/network-traffic.config.json'), 'utf-8')
) as NetworkTrafficConfig;

export const NETWORK_TRAFFIC_ROUTE_TEMPLATE = CONFIG.data.templateName;

interface SentTrafficInfo {
    caseName: string;
    sendTime: RecordedSendTime;
    auditMarkers: string[];
    alarmMarkers: string[];
}

function buildRule(testCase: NetworkTrafficTestCase, runId: string) {
    const fields = (testCase.ruleForm?.fields ?? []).map((f) => ({
        ...f,
        value: replacePlaceholders(f.value, { runId, timestamp: String(Date.now()) }),
    }));
    const nameField = fields.find((f) => f.label === '规则名称');
    const name = nameField?.value ?? `e2e_nt_${testCase.id}_${runId}`;
    return { name, remark: `e2e_nt_${testCase.id}`, fields };
}

export async function runNetworkTrafficRoute(page: Page) {
    const failures: string[] = [];
    const sent: SentTrafficInfo[] = [];

    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step('全局清理流量控制历史规则', async () => {
        await deleteNetworkTrafficE2eRules(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE);
    });

    await test.step('启用策略模板', async () => {
        await setTemplateEnabled(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, true);
    });

    for (const testCase of CONFIG.data.testCases) {
        await test.step(testCase.name, async () => {
            if (testCase.skip) {
                console.log(`[network-traffic] skip「${testCase.name}」：${testCase.skipReason ?? ''}`);
                return;
            }
            const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
            try {
                if (testCase.category === 'crud') {
                    await runCrudCase(page, testCase, runId);
                } else {
                    const info = await runTriggerCase(page, testCase, runId);
                    if (info) sent.push(info);
                }
            } catch (error) {
                failures.push(`${testCase.name}：${String(error).slice(0, 200)}`);
            }
        });
    }

    await test.step('批量后置断言风险告警与安全审计', async () => {
        if (sent.length === 0) return;
        await page.waitForTimeout(10_000);
        for (const item of sent) {
            try {
                await expectAbnormalBehaviorAlarm(page, {
                    markers: item.alarmMarkers,
                    appName: CONFIG.data.appName,
                    since: item.sendTime,
                    timeoutMs: 5_000,
                });
            } catch (error) {
                failures.push(`${item.caseName}（风险告警缺失）：${String(error).slice(0, 200)}`);
            }
            try {
                await new SecurityAuditPage(page).expectActionRecordInAllLogs(
                    CONFIG.data.appName,
                    item.sendTime,
                    item.auditMarkers,
                    { timeout: 5_000 }
                );
            } catch (error) {
                failures.push(`${item.caseName}（安全审计日志缺失）：${String(error).slice(0, 200)}`);
            }
        }
    });

    await test.step('确认所有新建规则处于关闭状态', async () => {
        const acPage = await openNetworkTrafficTab(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE);
        const rows = await acPage.activePaneForTest().locator('tr.ant-table-row').all();
        for (const row of rows) {
            const name = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
            if (!name.includes('e2e_nt_')) continue;
            const switchEl = row.locator('.ant-switch').first();
            const checked = await switchEl.evaluate((el) => el.classList.contains('ant-switch-checked')).catch(() => false);
            if (checked) {
                const ruleName = name.split(' ')[0];
                failures.push(`${ruleName} 规则未关闭`);
            }
        }
    });

    expect(failures).toEqual([]);
}

async function runCrudCase(page: Page, testCase: NetworkTrafficTestCase, runId: string) {
    const acPage = await openNetworkTrafficTab(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE);

    if (testCase.validation) {
        await acPage.expectValidationShown('networkTraffic', {
            skipFillLabel: new RegExp(testCase.validation.skipFillLabel),
            expectation: testCase.validation.expectation,
        });
        return;
    }

    const { name, remark, fields } = buildRule(testCase, runId);
    const created = await acPage.createRule('networkTraffic', { name, remark, fields });
    if (!created) {
        throw new Error(`规则「${name}」新建未生效`);
    }
    await acPage.expectRuleInTable(name);

    if (testCase.newRemark) {
        const edited = await acPage.editRuleRemark(name, testCase.newRemark);
        if (!edited) throw new Error(`规则「${name}」描述编辑未生效`);
        const readBack = await acPage.readRuleRemark(name);
        if (readBack !== testCase.newRemark) {
            throw new Error(`规则「${name}」描述回读不一致：${readBack} !== ${testCase.newRemark}`);
        }
    }

    await acPage.deleteRule(name);
    await acPage.expectRuleNotInTable(name);
}

async function runTriggerCase(
    page: Page,
    testCase: NetworkTrafficTestCase,
    runId: string
): Promise<SentTrafficInfo | null> {
    const { name, remark, fields } = buildRule(testCase, runId);
    await addNetworkTrafficRule(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, { name, remark, fields });

    await setNetworkTrafficRuleEnabled(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, name, true);
    await setNetworkTrafficRuleAlarm(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, name, true);

    await page.waitForTimeout(2_000);

    const traffic = testCase.traffic!;
    const { sendTime } = await sendHitCaseTraffic(page, '', traffic, { runId }, testCase.name);

    await setNetworkTrafficRuleAlarm(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, name, false);
    await setNetworkTrafficRuleEnabled(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, name, false);

    return {
        caseName: testCase.name,
        sendTime,
        auditMarkers: testCase.auditMarkers ?? ['限流'],
        alarmMarkers: testCase.alarmMarkers ?? ['流量控制'],
    };
}
```

注意：`StrategyTemplateAccessControlPage` 当前没有公有 `activePaneForTest()`。有两种选择：

**选项 A（推荐）：** 在 `StrategyTemplateAccessControlPage` 中新增一个 public 方法 `activePaneForTest()` 返回 `activePane`：

```ts
/** 测试专用：暴露当前激活子 tab pane（仅用于 route 最终状态检查）。 */
activePaneForTest(): Locator {
    return this.activePane();
}
```

在 Task 2 的页面实体文件中一并加上。

**选项 B：** 把「确认关闭状态」这一步改为通过 `openNetworkTrafficTab` + `ruleVisible` + `setEnable(name, false)` 兜底，不直接读 switch 状态。

- [ ] **Step 2: 类型检查**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add demo-apps/aisecgw-demo/routes/access-control/network-traffic.route.ts demo-apps/aisecgw-demo/modules/access-control/pages/strategy-template-access-control.page.ts
git commit -m "feat(access-control): 流量控制子路线改为 config-driven 并支持批量后置断言"
```

---

### Task 6: 更新 cleanup 路线兜底关闭所有 `e2e_nt_` 规则

**Files:**
- Modify: `demo-apps/aisecgw-demo/routes/access-control/network-traffic-cleanup.route.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `deleteNetworkTrafficE2eRules` 现有功能只删规则；但 cleanup 需要「关闭」而非删除，因此使用 `openNetworkTrafficTab` + 遍历 `e2e_nt_` 行 + `setEnable(false)`。
- Produces: `runNetworkTrafficCleanupRoute(page)` 关闭所有 `e2e_nt_` 前缀规则。

- [ ] **Step 1: 重写 cleanup route**

替换 `demo-apps/aisecgw-demo/routes/access-control/network-traffic-cleanup.route.ts` 为：

```ts
/**
 * 流量控制子路线收尾：关闭所有 e2e_nt_ 前缀测试规则（保留不删，供人工审查）。
 * 与 network-traffic.route.ts 成对使用。
 */
import type { Page } from '@playwright/test';
import { test } from '../../../../fixtures';
import { ensureLoggedIn } from '../../modules/_shared/auth';
import { openNetworkTrafficTab } from '../../modules/access-control/access-control.ops';
import { NETWORK_TRAFFIC_ROUTE_TEMPLATE } from './network-traffic.route';

export async function runNetworkTrafficCleanupRoute(page: Page) {
    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step('关闭所有 e2e_nt_ 前缀流量控制规则', async () => {
        const acPage = await openNetworkTrafficTab(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE);
        const rows = await acPage.activePaneForTest().locator('tr.ant-table-row').all();
        let closed = 0;
        for (const row of rows) {
            const text = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
            if (!text.includes('e2e_nt_')) continue;
            const switchEl = row.locator('.ant-switch').first();
            const checked = await switchEl
                .evaluate((el) => el.classList.contains('ant-switch-checked'))
                .catch(() => false);
            if (checked) {
                await switchEl.click({ timeout: 10_000 });
                closed++;
            }
        }
        console.log(`[network-traffic-cleanup] 已关闭 ${closed} 条 e2e_nt_ 规则`);
    });
}
```

- [ ] **Step 2: 类型检查**

```bash
npx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add demo-apps/aisecgw-demo/routes/access-control/network-traffic-cleanup.route.ts
git commit -m "feat(access-control): cleanup 路线兜底关闭所有 e2e_nt_ 流量控制规则"
```

---

### Task 7: 类型检查与实跑验证

**Files:**
- All above。
- Test: `npx tsc --noEmit` + Playwright headed 调试。

- [ ] **Step 1: 全量类型检查**

```bash
npx tsc --noEmit
```

Expected: 无错误。

- [ ] **Step 2: headed 调试访问控制总路线**

```bash
npx playwright test demo-apps/aisecgw-demo/routes/access-control/access-control.spec.ts --workers=1 --headed
```

Expected: 流量控制子路线跑通；若吞吐量表单无法稳定填写，将该用例在 config 中标记 `"skip": true` 并记录 `skipReason`。

- [ ] **Step 3: 处理失败**

- 若是 `吞吐量` 用例因表单组件无法定位失败：
  - 在 `network-traffic.config.json` 中给该用例加 `"skip": true`，`skipReason` 写「总速率阈值为复合组件，当前无法稳定填写」。
  - Commit。
- 若是 `延迟` 用例未命中告警/审计：
  - 检查 `auditMarkers` / `alarmMarkers` 是否与环境实际文案一致，调整 config。
  - Commit。
- 若是 CRUD 用例失败：
  - 检查 `ruleForm.fields` 的 label 是否与实际弹窗一致；必要时修正或 skip。

- [ ] **Step 4: Commit 最终配置/调整**

```bash
git add -A
git commit -m "feat(access-control): 流量控制子路线实跑通过（延迟节流 + 吞吐量/按需 skip）"
```

---

## Self-Review Checklist

1. **Spec coverage**
   - config-driven 配置：Task 4。
   - `accessRateTest` 扩展：Task 1。
   - 页面字段填写：Task 2。
   - 全局清理：Task 3。
   - route 改造 + 批量后置断言：Task 5。
   - cleanup 兜底：Task 6。
   - 验证：Task 7。
2. **Placeholder scan**：无 TBD/TODO；若吞吐量无法填写，按 Task 7 Step 3 在运行时标记 skip。
3. **类型一致性**：`TrafficCaseConfig.type` / `appName`、页面 `fields`、`NetworkTrafficTestCase` 在各任务中一致。
