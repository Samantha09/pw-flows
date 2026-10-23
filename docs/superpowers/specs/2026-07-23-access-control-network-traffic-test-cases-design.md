# 访问控制 - 流量控制策略测试用例设计

**日期：** 2026-07-23  
**对应计划：** 待 `writing-plans` 阶段生成  
**状态：** 设计已确认，待实现

---

## 1. 目标

把 demo-apps 中「访问控制 → 流量控制」子路线从单条硬编码的「延迟节流」触发用例，升级为 **config-driven + 批量后置断言** 的标准范式：

- 补充独立 JSON 配置，覆盖结构 CRUD 与限流类型触发。
- 本次先做 **延迟节流** 与 **吞吐量** 两类触发用例，其余限流类型先 `skip` 并写明原因。
- 触发类用例增加 **风险告警「异常行为告警」tab** 断言，与安全审计「全部」tab 断言一起批量后置执行。

---

## 2. 范围

| 优先级 | 内容 |
|---|---|
| P0 | 新增 `network-traffic.config.json` 三段式配置。 |
| P0 | 扩展 `TrafficCaseConfig` / `sendHitCaseTraffic` 支持 `accessRateTest` 类型。 |
| P0 | 改造 `network-traffic.route.ts`：全局清理 → 模板启用 → 遍历用例 → 批量后置断言。 |
| P0 | 延迟节流 trigger 用例：建规则 → 开开关 → 访问速率测试 → 关开关 → 批量断言风险告警 + 安全审计。 |
| P1 | 吞吐量 trigger 用例：同上，仅表单字段与命中标记不同。 |
| P1 | 1~2 条 CRUD 用例：规则名称必填校验、编辑规则描述并回读。 |
| P2 | 其他限流类型（直接拒绝等）先 `skip`，待后续探明表单结构后再放开。 |

---

## 3. 关键文件

- `demo-apps/aisecgw-demo/config/access-control/network-traffic.config.json` — 新增配置。
- `demo-apps/aisecgw-demo/routes/access-control/network-traffic.route.ts` — 改造主路线。
- `demo-apps/aisecgw-demo/modules/access-control/access-control.ops.ts` — 新增配置化建规则 / 全局清理。
- `demo-apps/aisecgw-demo/modules/access-control/pages/strategy-template-access-control.page.ts` — `fillRuleForm` 支持按配置填写流量控制字段。
- `demo-apps/aisecgw-demo/modules/traffic/traffic-case.config.ts` — 扩展 `accessRateTest` 类型。
- `demo-apps/aisecgw-demo/modules/traffic/traffic-verify.utils.ts` — `sendHitCaseTraffic` 支持 `accessRateTest`。
- `demo-apps/aisecgw-demo/routes/access-control/network-traffic-cleanup.route.ts` — 兜底关闭残留规则。

---

## 4. 配置结构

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
            "吞吐量": "吞吐量限流，需填总速率阈值",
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
                "traffic": { "type": "accessRateTest" },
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
                "traffic": { "type": "accessRateTest" },
                "auditMarkers": ["限流", "吞吐量"],
                "alarmMarkers": ["流量控制", "限流"]
            }
        ]
    }
}
```

说明：

- `ruleForm.fields` 按弹窗字段出现顺序描述，实现层根据 `kind` 选择 input / radio / number 等填写方式。
- `{{runId}}` 占位符由 route 在运行时替换，保证每轮规则名唯一。
- 若运行时确认「吞吐量」表单为复合组件无法稳定填写，将该用例改为 `"skip": true` 并补充 `skipReason`。

---

## 5. Route 流程

改造后的 `network-traffic.route.ts` 执行顺序：

1. **确认已登录**
2. **全局清理**：进入「流量控制」tab，删除所有 `e2e_nt_` 前缀残留规则。
3. **启用模板**：调用 `setTemplateEnabled(templateName, true)`。
4. **遍历 `data.testCases`**：
   - `crud`：
     - 校验用例：打开新增弹窗，跳过指定字段，提交后断言错误文案。
     - 编辑用例：新建规则 → 编辑描述 → 回读并断言 → 删除规则。
   - `trigger`：
     - 生成 `runId`，替换配置中的 `{{runId}}` 占位符。
     - 新建规则（`addNetworkTrafficRuleByConfig`）。
     - 开启规则启用开关与告警开关。
     - `waitForTimeout(2_000)`。
     - 发送访问速率测试流量，记录 `sendTime`。
     - 立即关闭规则启用开关与告警开关（还原），规则保留。
     - 收集 `{ sendTime, auditMarkers, alarmMarkers, caseName }` 到待断言列表。
5. **批量后置断言**（所有 trigger 用例跑完后）：
   - 先 `waitForTimeout(10_000)` 等待告警/审计聚合。
   - 对每个 trigger 用例：
     - 风险告警「异常行为告警」tab：`expectAbnormalBehaviorAlarm({ markers: alarmMarkers, appName, since: sendTime, timeoutMs: 5_000 })`。
     - 安全审计「全部」tab：`expectActionRecordInAllLogs(appName, sendTime, auditMarkers, { timeout: 5_000 })`。
   - 任一失败计入 `failures`。
6. **最终硬断言**：`expect(failures).toEqual([])`。
7. **确认所有规则处于关闭状态**。

---

## 6. Page / Ops 扩展

### 6.1 页面实体

`StrategyTemplateAccessControlPage.fillRuleForm('networkTraffic', modal, rule)` 不再写死「延迟 + 请求间隔 10」，而是根据传入的 `fields` 填写：

- `kind: 'input'`：按 label 找到 input/textarea 填写。
- `kind: 'radio'`：在 label 所在容器内点击指定文案的 radio。
- `kind: 'number'`：按 label 找到 `.ant-input-number-input` 或 `input[type=number]` 填写。

新增私有 helper：

- `fillRadioByLabel(modal, labelPattern, value)`
- `fillNumberByLabel(modal, labelPattern, value)`

### 6.2 Ops

新增函数（签名可随实现微调）：

```ts
export async function addNetworkTrafficRuleByConfig(
    page: Page,
    templateName: string,
    testCase: NetworkTrafficTestCase,
    runId: string
): Promise<StrategyTemplateAccessControlPage>

export async function deleteNetworkTrafficE2eRules(
    page: Page,
    templateName: string,
    namePattern?: RegExp
): Promise<number>
```

---

## 7. 流量触发与断言

### 7.1 发送流量

扩展 `TrafficCaseConfig`：

```ts
type?: 'proxyRequest' | 'browserPage' | 'difyLogin' | 'difyLoginFailed' | 'difyChat' | 'fileUpload' | 'accessRateTest';
```

`accessRateTest` 专用字段：

```ts
interface AccessRateTestTrafficConfig {
    type: 'accessRateTest';
    appName: string;
}
```

`sendHitCaseTraffic` 增加分支：

```ts
if (hitCase.type === 'accessRateTest') {
    const result = await sendTraffic(page, { type: 'accessRateTest', appName: hitCase.appName });
    return { sendTime: result.sendTime, responseStatus: 0, method: 'RATE_TEST', path: '/' };
}
```

`responseStatus` 对访问速率测试无意义，统一返回 `0`，route 不再断言 HTTP 状态码，只断言审计/告警。

### 7.2 批量断言

- 所有 trigger 用例的流量发完后统一等待 10s。
- 风险告警使用 `modules/real-time-protection/risk-warning/risk-warning.ops.ts` 的 `expectAbnormalBehaviorAlarm`。
- 安全审计使用 `modules/_shared/pages/security-audit.page.ts` 的 `expectActionRecordInAllLogs`。
- 单条读取超时 5s，避免把轮询时间堆成分钟级。

---

## 8. 清理与还原

| 阶段 | 动作 | 说明 |
|---|---|---|
| 路线开头 | 删除 `e2e_nt_` 前缀历史规则 | 防止残留规则毒化代理流量 |
| trigger 用例内部 | 测完后关闭规则启用与告警开关 | 规则保留，便于排查 |
| 路线末尾 | 断言所有新建规则处于关闭状态 | 兜底检查 |
| cleanup 路线 | `network-traffic-cleanup.route.ts` 关闭所有 `e2e_nt_` 前缀规则 | 测试任务收尾 |

---

## 9. 风险与 skip 策略

| 风险 | 处理 |
|---|---|
| 吞吐量表单为 ThresholdTO 复合组件，DOM 不稳定 | 先尝试用 number input 填写；若探查失败，在配置中标记 `skip: true` 并写 `skipReason`。 |
| 访问速率测试页按钮未出现或被限流拦截 | 失败计入 `failures`，不影响后续用例。 |
| 风险告警/审计聚合慢 | 严格 10s 聚合 + 5s 读取；仍失败则按实跑结果调整 markers。 |
| 多限流规则同时启用互相干扰 | route 内串行启用/关闭，任意时刻只开启一个规则。 |

---

## 10. 验证步骤

1. `npx tsc --noEmit`
2. 调试整跑访问控制总路线：
   ```bash
   npx playwright test demo-apps/aisecgw-demo/routes/access-control/access-control.spec.ts --workers=1 --headed
   ```
3. 若需要单独调试流量控制子路线，新增 `network-traffic.spec.ts` 并运行：
   ```bash
   npx playwright test demo-apps/aisecgw-demo/routes/access-control/network-traffic.spec.ts --workers=1 --headed
   ```
4. 无 headed 跑主路线时不加 `--reporter=list`，让 `playwright.config.ts` 的 reporter 数组生效。

---

## 11. 回滚方案

- 若触发类用例在当前环境无法命中，可将对应用例 `category` 改为 `crud` 或加 `skip: true`。
- 若 `accessRateTest` 扩展影响其他调用方，可回滚 `TrafficCaseConfig` 与 `sendHitCaseTraffic` 的变更，保留 route 硬编码调用 `sendTraffic` 的分支。
- CRUD 与配置解析代码独立，不影响现有 `basic-access-control` 路线。
