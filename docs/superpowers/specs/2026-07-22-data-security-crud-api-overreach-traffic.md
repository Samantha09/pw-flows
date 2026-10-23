# Specs：数据安全策略 CRUD 与 API越权访问造流量

对应 plan：`docs/superpowers/plans/2026-07-22-data-security-crud-api-overreach-traffic.md`

## 1. 问题分析

- 数据脱敏/数据泄露 tab 为脚手架占位，无真实用例；需对全部策略行做规则 CRUD。
- scan-ops 现状两个缺口：
  1. tab 导航只会"菜单→列表页→点 tab"，模板详情页内的 tab 点不到（实测 `Tab 点击失败`）；
  2. 提示词固定且明确排除"表格行操作/弹窗处理/表单填写"，CRUD 需要的元素抽不到；且 DOM 只抽顶层，抽屉/弹窗内部不可见。
- API越权访问检测（账号安全 tab，（0）子规则）需建规则后造违规流量 + 告警断言；其抽屉表单结构未知（待探查）。

## 2. scan-ops 改造设计（阶段 0）

### 2.1 config schema 增量（protection-setting.config.json testCase）

```jsonc
{
  "id": "inner-data-masking",
  "name": "数据脱敏",
  "menuPath": ["防护设置", "策略模板", "数据脱敏"],
  "templateName": "auto_strategy_template",  // 可选：详情页 tab 时必填
  "scanProfile": "ruleTableCrud"             // 可选：提示词 profile，默认 basic
}
```

### 2.2 `agent/utils/template-detail.ts`（新）

```typescript
/** 在策略模板列表页按名搜索并打开详情（策略设置），成功返回 true。 */
export async function openTemplateDetailByName(page: Page, name: string): Promise<boolean>;
```
- 步骤：重置搜索 → 搜索框填 name → 行内「策略设置」链接点击 → 详情标题可见。
- 选择器参考 demo-apps `strategy-template.ops.ts`（`openTemplateSettingsByName`），agent 内自实现，不跨目录 import。
- 失败（搜不到/链接不可见/详情未出）返回 false 并 console 记原因，不抛错。

### 2.3 scan-ops.spec.ts 导航段

```typescript
interface ScanTarget {
    moduleKey: string; moduleTitle: string;
    pageKey: string; pageTitle: string;
    menuPath: string[];
    templateName?: string;   // 新增
    scanProfile?: string;    // 新增
}
```
- isTab 分支：父页面导航成功后，若 `templateName` → `openTemplateDetailByName(page, templateName)`，失败则记日志跳过；再 `clickTabByText`。
- 无 `templateName`：行为与现状完全一致。

### 2.4 提示词模块页面类型化（scan-ops.prompt.ts）

```typescript
export type ScanOpsProfile = 'basic' | 'ruleTableCrud' | 'drawerCrud' | 'ruleForm';
export function buildScanOpsPrompt(dom: DomInfo, className: string, profile?: ScanOpsProfile): string;
```

- `basic`：现状 prompt，一字不动。
- `ruleTableCrud`：basic 基础上放开"不要表格行操作/弹窗处理"限制，追加要求：
  - 识别：添加规则按钮、规则表格、行内操作链接（设置/编辑/删除）、设置抽屉入口；
  - 允许生成 `openRowSettingsDrawer(page, rowName)`、`clickAddRule(page)` 等行/弹窗 ops；
  - 仍禁止表单填写类 ops（表单由 ruleForm profile 单独抽取）。
- `drawerCrud`：面向抽屉 DOM，识别抽屉内 添加按钮/规则表/行操作，函数名带 inDrawer 后缀。
- `ruleForm`：面向弹窗 DOM，**不生成 ops**，输出表单字段摘要：

```jsonc
{
  "formFields": [
    { "label": "规则名称", "kind": "input|textarea|select|multiSelect|radio|switch|inputNumber",
      "id": "ruleName", "required": true, "options": ["..."] }
  ]
}
```

- ScanOpsResult 不变（basic/ruleTableCrud/drawerCrud 用）；ruleForm 输出 `ScanOpsFormResult { formFields }`，仅落 `logs/scan-ops-form-<pageKey>.json`，不合并进代码。

### 2.5 引导式多趟扫描流程（scanProfile=ruleTableCrud）

```
顶层 DOM → ruleTableCrud → mergePageEntity/mergeOps（现逻辑）
  └─ try: 点首行「设置」→ 抽屉 DOM → drawerCrud → merge（失败仅记日志）
       └─ try: 点「添加」→ 弹窗 DOM → ruleForm → logs/scan-ops-form-<pageKey>.json（取消关闭）
            └─ 关闭抽屉，恢复页面状态
```
- 交互趟的点击用通用选择器（行内 hasText('设置')、按钮 hasText('添加')），不用 LLM 产物，避免产物错误级联。
- 每趟独立 try/catch：交互趟是增强，单趟失败不影响已合并产物。

### 2.6 错误处理

- 导航失败/模板详情打不开/tab 点不到：记日志跳过该 target（现状语义不变）。
- LLM 输出解析失败：整 target 记失败跳过（现状语义）。
- 交互趟异常：记 `[scan-ops] 交互趟失败：<阶段>` 继续。

## 3. 数据脱敏/数据泄露 CRUD 设计（阶段 2）

### 3.1 config（新：`data-masking.config.json` / `data-leakage.config.json`，三段式）

```jsonc
{
  "_docs": { "description": "...", "testCases": "...", "ruleForm": "..." },
  "metadata": { "module": "防护设置", "moduleKey": "protection-setting",
                "feature": "data-masking", "placeholder": false,
                "templateName": "auto_strategy_template", "tabName": "数据脱敏" },
  "data": {
    "testCases": [
      { "id": "xxx", "name": "<策略行名>", "category": "crud",
        "ruleForm": { "fields": [
          { "kind": "input", "id": "ruleName", "value": "e2e_{{runId}}" },
          { "kind": "select", "id": "riskLevel", "option": "低风险" }
        ] },
        "drawerColumns": ["规则内容", "角色", "操作"]  // 可选
      }
    ]
  }
}
```

### 3.2 page/ops 接口

```typescript
// page（scan-ops 产物基础上补齐）
drawerRowKeys(): Promise<string[]>                       // 抽屉内规则行 data-row-key 快照
openAddRuleModal(): Promise<Locator>                     // 点添加 → 返回弹窗
createRuleWithForm(modal, fields: RuleFormField[]): Promise<void>  // 按 kind 填字段 → 提交
deleteRuleByKey(rowKey: string): Promise<void>           // 删除 → 确认 → 行消失

// ops
exerciseRuleCrud(page, tab, testCase): Promise<void>
// 快照 keys → 添加（ruleForm，占位符替换）→ 新 key diff 断言出现 → 删除新 key → 断言消失
```

- 唯一性：规则名含 `{{runId}}`；删除锚定 data-row-key diff，**只删自建行**。
- 表单引擎字段 kind 与 API合规 ruleForm 一致（input/textarea/select/multiSelect/radio/switch/inputNumber）。

### 3.3 路线（inner-data-masking.route.ts / inner-data-leakage.route.ts 替换占位）

- test.step 序列：确认登录 → 打开模板详情+tab → 逐策略行 CRUD step → `expect(failures).toEqual([])`。
- 每行独立 try/catch 记 failures + createRouteLogger 落 `logs/<name>.log`。

## 4. API越权访问检测造流量设计（阶段 3）

### 4.1 account-security.config.json 增量（apiOverreachDetection 用例）

```jsonc
{ "id": "apiOverreachDetection", "name": "API越权访问检测", "category": "trigger",
  "subRuleCreate": { "fields": [ /* 按阶段1表单 dump 配置 */ ] },
  "traffic": { "type": "proxyRequest", "method": "POST",
               "path": "<已发现接口>", "headers": { "...": "按越权语义" },
               "auditMarkers": ["API越权访问检测"] } }
```

- category 新增 `trigger`（建规则+造流量+告警，区别于 primary 的调阈值+造流量）；route 按 category 分发。
- 告警断言复用 `expectAbnormalBehaviorAlarm`（风险告警 → 异常行为告警 tab）。

### 4.2 ops/route

```typescript
prepareOverreachHit(page, browser, proxyBaseUrl, testCase): Promise<AccountSecurityPreparedHit>
restoreOverreachCase(page, restoreCtx): Promise<void>   // 删自建规则 + 开关还原
```
- prepare：开开关 → 建规则（记录 ruleKey）→ 等 2s 下发 → 发流量；**不还原**（聚合延迟假说）。
- route：step 排在撞库之后（触发类沉底）；告警断言后统一还原。
- 降级条款：抽屉无添加入口/弹窗只读 → 退回结构 smoke + 日志标注，plan 变更报用户确认。

## 5. 测试策略

1. 阶段 0：`npm run agent -- scan-ops -t inner-data-masking|inner-data-leakage --demo-root demo-apps/aisecgw-demo` 成功；产物 tsc 通过 + 人工 review。
2. 阶段 2：两路线实跑，每行 CRUD 闭环通过；跑前跑后行数一致（内置规则零副作用）。
3. 阶段 3：账号安全路线实跑，API越权 step 规则建成、流量发出、告警断言按降级条款处理。
4. 全量 `npx tsc --noEmit`；主路线测试不加 `--reporter=list`；agent 测试精确指定 spec（不整跑 `npx playwright test agent`）。
