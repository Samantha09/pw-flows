# Specs：账号安全其余策略 CRUD + 流量触发用例

对应 plan：`docs/superpowers/plans/2026-07-22-account-security-remaining-triggers.md`

## 1. 问题分析

- 账号安全 tab 下 8 个风险行当前仅 builtin smoke，未验证规则 CRUD 与流量触发。
- 各风险触发条件差异大：有的靠阈值编辑（僵尸账号、非工作时间），有的靠请求头伪造（异地登录 XFF 假说），有的靠角色/接口白名单（未授权访问、知识库越权），有的涉及登录密码策略（弱口令）。
- 必须避免再次故意输错密码导致 Dify 账号锁定；涉及登录的流量优先用成功登录，并控制次数。
- 与 API越权不同，这些风险的弹窗/抽屉结构完全未知，必须先做表单结构发现。

## 2. 发现阶段设计

### 2.1 页面 dump 接口

```typescript
// account-security.page.ts
async dumpRiskDrawerStructure(riskName: string): Promise<string>
```

输出示例：

```
风险：僵尸账号突发访问
抽屉可见：true
列头：规则内容 / 风险等级 / 操作
空表提示：暂无数据
添加按钮：有
编辑按钮：无（无内置规则）
```

### 2.2 弹窗 dump 接口

沿用现有 `modalDebugText` 风格（如尚未抽取，则新增 `readModalFormStructure(): Promise<string>`），输出每个 `.ant-form-item`：

```
弹窗标题：添加僵尸账号突发访问规则
- 应用资产 [select#appId] 必填
- 规则描述 [textarea#policyDesc] disabled
- 账号白名单 [select#accountWhitelist] 多选
- 触发阈值 [inputNumber#threshold] 必填
...
```

### 2.3 触发方式验证

对探查支持自定义规则/阈值编辑的风险，小批量发测试流量验证告警是否产生：

- `difyLogin`：用 `loginDifyAccountViaProxy` 成功登录，记录 sendTime；
- `proxyRequest`：用 `sendHitCaseTraffic`，可带自定义 headers（如 XFF）；
- 如 10s 告警轮询无记录，记录为「产品侧未评估测试流量」，该风险降级为 builtin 或 skip。

## 3. 配置设计

### 3.1 单条用例 schema

```jsonc
{
  "id": "offHoursAccess",
  "name": "非工作时间访问",
  "category": "primary",          // 或 trigger / builtin
  "subRuleEdit": {                // primary 类
    "ruleContentPattern": "工作时间",
    "fields": [
      { "kind": "inputNumber", "index": 0, "value": "0" },
      { "kind": "inputNumber", "index": 1, "value": "1" }
    ]
  },
  "subRuleCreate": {              // trigger 类
    "role": "dify_allow",
    "roleDescription": "...",
    "ruleForm": { "fields": [ /* ... */ ] }
  },
  "traffic": {
    "type": "difyLogin",          // 或 proxyRequest / difyLoginFailed（避免）
    "account": "panyong@secsmart.com",
    "auditMarkers": ["非工作时间访问"]
  }
}
```

### 3.2 category 决策规则

- `primary`：抽屉有内置规则且可通过「编辑」改阈值触发；
- `trigger`：抽屉有「添加」入口，可建自定义规则，且能构造可靠流量触发；
- `builtin`：无入口，或入口存在但产品侧不评估测试流量；
- `builtin` + `skip: true`：入口存在但触发需要故意破坏账号（如弱口令需要把真账号密码改弱）。

## 4. ops 接口设计

### 4.1 泛化 primary

```typescript
export interface AccountSecurityPreparedPrimary {
  sent: AccountSecuritySentTraffic;
  restoreCtx: AccountSecurityPrimaryRestoreContext;
}

export interface AccountSecurityPrimaryRestoreContext {
  caseName: string;
  ruleContentPattern: string;
  masterWas: boolean;
  enabledWas: boolean;
  alarmWas: boolean | null;
  thresholdSnapshot: string[];
}

export async function preparePrimaryHit(
  page: Page,
  browser: Browser,
  proxyBaseUrl: string,
  testCase: AccountSecurityTestCase
): Promise<AccountSecurityPreparedPrimary>;

export async function restorePrimaryCase(
  page: Page,
  restoreCtx: AccountSecurityPrimaryRestoreContext
): Promise<void>;
```

与撞库区别：

- 撞库专用函数只发 `difyLoginFailed`；
- 泛化版本根据 `testCase.traffic.type` 分发：
  - `difyLogin`：成功登录一次，返回 sendTime；
  - `difyLoginFailed`：保持原逻辑，但不再新增使用（撞库已 skip）；
  - `proxyRequest`：按 `sendHitCaseTraffic` 发送。

### 4.2 泛化 trigger

```typescript
export interface AccountSecurityPreparedTrigger {
  sent: AccountSecuritySentTraffic;
  restoreCtx: AccountSecurityTriggerRestoreContext;
}

export interface AccountSecurityTriggerRestoreContext {
  caseName: string;
  ruleKey: string;
  masterWas: boolean;
  enabledWas: boolean;
  alarmWas: boolean | null;
}

export async function prepareTriggerHit(
  page: Page,
  browser: Browser,
  proxyBaseUrl: string,
  testCase: AccountSecurityTestCase
): Promise<AccountSecurityPreparedTrigger>;

export async function restoreTriggerCase(
  page: Page,
  restoreCtx: AccountSecurityTriggerRestoreContext
): Promise<void>;
```

与 API越权区别：

- API越权专用函数固定使用 `$appInterfacePath`/`$appInterfaceMethod` 哨兵；
- 泛化版本保留哨兵替换能力，但哨兵使用与否由 config 字段决定；
- 角色 ensure 仍由 `LLMApplicationPage.ensureRoleFromCard` 完成，按需调用（config 有 `role` 才 ensure）。

### 4.3 成功登录流量辅助

```typescript
// dify-login.utils.ts
export async function sendDifyLoginSuccessTraffic(
  browser: Browser,
  proxyBaseUrl: string,
  account: DifyLoginAccount
): Promise<RecordedSendTime>;
```

实现：复用 `loginDifyAccountViaProxy`，在 `finally` 前 `recordSendTime()` 并返回。

## 5. route 编排

```typescript
// account-security.route.ts
for (const testCase of ACCOUNT_SECURITY_BUILTIN_CASES) {
  // 结构 smoke
}

for (const testCase of ACCOUNT_SECURITY_PRIMARY_CASES) {
  if (testCase.skip) { /* 只记日志 */ }
  else {
    preparePrimaryHit(...);
    expectAbnormalBehaviorAlarm(...);
    restorePrimaryCase(...);
  }
}

for (const testCase of ACCOUNT_SECURITY_TRIGGER_CASES) {
  // 同 trigger 循环（泛化后 API越权也走这里）
}
```

- 撞库仍保留 skip 逻辑，不进入 primary 循环或单独处理；
- 每个用例独立 prepare/告警/restore，失败收集 failures；
- 末尾统一 `expect(failures).toEqual([])`。

## 6. 测试策略

1. 阶段 1：跑一次 discovery spec，人工 review `logs/account-security-remaining-discovery.json`；
2. 阶段 2 后：每个新 trigger 字段集跑回放探针；
3. 阶段 3 后：单条用例 isolated 验证（`test.only` 或独立 spec）确认流量触发；
4. 阶段 4：全路线实跑；
5. `npx tsc --noEmit`；
6. 主路线 `npx playwright test .../account-security.spec.ts --workers=1`（不加 `--reporter=list`）。

## 7. 风险与降级

| 风险 | 可能结果 | 处理 |
|---|---|---|
| 某行弹窗含 disabled 字段未识别 | 回放探针/路线 fill 超时 | 探查阶段必须 dump disabled 状态；回填 lessons |
| 某行触发条件无法被测试流量满足 | 10s 告警无记录 | 该风险降级为 builtin 或 skip，plan 内记录原因 |
| 成功登录过密触发 429 | 账号再次锁定 | 控制登录次数，同一账号不同用例复用一次登录；必要时 skip |
| 角色/接口依赖与 API越权冲突 | 角色被删或接口变化 | 角色 ensure 幂等保留；接口优先 app-interfaces.json |
