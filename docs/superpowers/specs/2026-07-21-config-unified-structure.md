# config 统一结构设计

## 问题分析

1. **三种结构并存**：脚手架占位（`module/moduleKey/pages[]/placeholder` 平铺）、三段式（`metadata/data`）、顶层平铺（`templateName/rule/conditionTestCases` 无分层），模块标识位置与用例组织方式各不相同。
2. **用例集合命名/形态不一**：`pages[].smokeTestCases[]`（step/action）、`data.templates[]`（id/name/category/ruleForm/traffic）、`conditionTestCases[]`（option/operator/value）。三者本质都是"测试用例集合"，可统一为 `data.testCases[]`，元素必含 `id`/`name`，业务字段保留各自语义。
3. **生成源头**：A 类占位结构由 `agent/utils/project-scaffolder.ts` 生成，统一必须改源头，否则下次 scaffold 回退旧结构；其 spec（`project-scaffolder.spec.ts:80-81`）断言同步。
4. **边界**：maf 的 `basic-access-control-conditions.spec.ts` 消费 `conditionTestCases`，但读的是 `maf/config/` 下自有副本——maf 资产不动，demo-apps 侧该字段无代码消费。

## 统一 Schema

### 顶层骨架（所有 config 必须遵守）

```json
{
  "_docs": {
    "description": "配置用途一句话描述（必填）",
    "...": "各模块自定义的字段/约定说明（保留现有内容）"
  },
  "metadata": {
    "module": "模块中文名（必填）",
    "moduleKey": "模块目录名（必填）",
    "feature": "页面/功能标识（页面级 config 必填；模块级占位 config 省略）",
    "placeholder": "boolean，是否脚手架占位（必填，显式标注）"
  },
  "data": {
    "...共享数据字段": "模块级共享数据（可选，如 rule/templateName）",
    "testCases": [ "...用例集合（见下）" ]
  }
}
```

### 用例元素（data.testCases[]）

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | string | 必填 | 英文标识（kebab-case 或 camelCase），在用例集合内唯一、稳定 |
| `name` | string | 必填 | 中文名（页面标题/模板名/条件选项名） |
| 其余 | — | 可选 | 用例特定字段，保留各模块现有语义（见下方各模块字段说明） |

#### API合规 用例字段说明（inner-api-compliance-testing）

| 字段 | 类型 | 消费方 | 含义 |
| --- | --- | --- | --- |
| `category` | `'primary' \| 'builtin' \| 'custom'` | route 编排 | 用例分发标记（本仓库配置概念，非产品概念）：`primary`=主模板（API参数合规性检测，ruleType 139，走专用创建流程）；`builtin`=内置模板（走 config 驱动的通用创建流程）；`custom` 预留 |
| `ruleParams` | `{ passwordCheckLocations?: string[] }` | `createPlainPasswordRule` | 明文密码模板专用创建参数：密码检测位置多选（如 `["请求体"]`） |
| `ruleForm` | `{ fields: ApiComplianceRuleFormField[] }` | `createRuleWithForm` | builtin 模板添加弹窗的通用字段操作配置（结构由 form-discovery spec 探查产出）；`fields` 为空表示开弹窗直接提交；`select` 无 `value` 表示选第一个选项 |
| `validations` | `[{ skipFillLabel: string(正则), expectation: string }]` | `expectValidationShown` | 表单校验用例：跳过匹配 `skipFillLabel` 的字段不填、补全其余必填项后提交，断言出现 `expectation` 提示文本；JSON 存正则字符串，config.ts 运行时编译为 RegExp |
| `closedLoop` | `ApiComplianceClosedLoopConfig` | agent 侧 `mock.ts` | 闭环/Dify 仿真触发配置：仿真入口链接文案、问答日志 tab、风险名候选、参数违规/预热/未命中/流量命中四种 prompt 模板（agent 用例消费，demo-apps 路线不消费） |
| `traffic` | `ApiComplianceTrafficConfig` | `sendHitCaseTraffic` | 命中流量配置：`type`（proxyRequest 经代理 fetch / browserPage 浏览器页面导航）、`method`/`path`/`headers`/`body`/`query`（均支持占位符）；路径取自已发现真实接口（maf/config/app-interfaces.json）；`auditMarkers` 仅用于日志备注，不做命中断言 |

> 上述说明同步补入 config `_docs`（当前 `_docs` 仅有 `ruleForm`/`traffic`/`placeholders`，缺 `closedLoop`/`ruleParams`/`validations`/`category`）。

#### 基础访问控制 用例字段说明（basic-access-control）

用例与 API合规 同构（`{ id, name, ruleForm }`），`ruleForm.fields` 按顺序描述一条规则条件的三个联动字段：

| 字段序 | kind | label（语义定位名） | 取值来源 |
| --- | --- | --- | --- |
| 1 条件选项 | `select` | `条件选项` | 可选值见 `_docs.rule.conditions.optionAllowed` |
| 2 逻辑符 | `select` | `逻辑符` | 可选值见 `_docs.rule.conditions.operatorAllowed` |
| 3 条件值 | `input`（固定文本）/ `select` + `pickFirstAvailable`（下拉类） | `条件值` | 下拉类的 `value` 为首选默认项，不存在时选第一个可用项（即原 `{{DYNAMIC:默认值}}` 语义） |

> `label` 为语义定位名，demo-apps 侧实现消费方时按页面实际 label 校准；当前 demo-apps 无代码消费本用例集合（maf 侧 spec 读 maf 自有副本，不随动）。

共享数据 `data.rule`：子路线新建规则的固定参数（`name`/`remark`/`protection`/`effectiveTime`/`conditions`）；`data.templateName`：所属策略模板名，需与测试前准备路线创建的模板一致。

共享数据 `data.traffic`：阻断验证造流量配置，**结构与 API合规 `traffic` 完全一致**（`type`/`method`/`path`/`headers`/`body`/`query`/`auditMarkers`），由 `verifyBasicAccessControlBlock` 经统一的 `sendHitCaseTraffic` 消费；阻断验证固定断言响应 405（产品阻断行为，不进配置），`auditMarkers: ["阻断"]` 用于安全审计「全部」tab 匹配。原为浏览器新开页导航的硬编码实现，本次改为 config 驱动的代理 fetch（行为等价，保留两次发送重试语义）。

#### 占位 config 用例字段说明（protection-setting 等 5 个）

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `menuPath` | string[] | 菜单导航路径（逐级菜单文案），`navigateViaMenu` 步骤按此点击 |
| `steps` | `[{ step: string, action: string }]` | 冒烟步骤：`step` 为步骤描述（test.step 名），`action` 为动作标识（`navigateViaMenu`/`expectLoaded`/`expectPrimaryActionsVisible`） |

### 各文件迁移对照

**inner-api-compliance-testing.config.json**

```diff
  "metadata": {
    "module": "防护设置",
+   "moduleKey": "protection-setting",
    "feature": "api-compliance",
+   "placeholder": false,
    "templateName": "AI安全网关自动化测试模板",
    "tabName": "API合规"
  },
  "data": {
    "rule": { ... },
-   "templates": [ ... ]
+   "testCases": [ ... ]   // 元素字段 id/name/category/ruleForm/traffic/validations/closedLoop 不变
  }
```

**basic-access-control.config.json**（demo-apps）

```diff
+ "metadata": {
+   "module": "访问控制",
+   "moduleKey": "access-control",
+   "feature": "basic-access-control",
+   "placeholder": false
+ },
+ "data": {
    "templateName": "AI安全网关自动化测试模板",
    "rule": { ... },
-   "conditionTestCases": [ { "option": "客户端IP", "operator": "等于", "value": "127.0.0.1" } ]
+   "testCases": [ {
+     "id": "client-ip", "name": "客户端IP",
+     "ruleForm": { "fields": [
+       { "kind": "select", "label": "条件选项", "value": "客户端IP" },
+       { "kind": "select", "label": "逻辑符", "value": "等于" },
+       { "kind": "input", "label": "条件值", "value": "127.0.0.1" }
+     ] }
+   } ]
+ }
```

18 条条件用例的 `id` 映射：`client-ip / account / account-group / request-path / response-body / response-body-label / request-body-label / request-param-label / business-type / request-method / request-param / request-body / region / server-ip / host / user-agent / referer / web-url`；`name` 取条件选项原文；固定值 → `input`，原 `{{DYNAMIC:x}}` → `select` + `pickFirstAvailable: true`（value 保留默认首选）。

**5 个占位 config**（以 protection-setting 为例）

```diff
- "module": "防护设置",
- "moduleKey": "protection-setting",
- "pages": [
-   { "title": "策略模板", "key": "strategy-template", "menuPath": [...],
-     "smokeTestCases": [ { "step": "...", "action": "navigateViaMenu" } ] }
- ],
- "placeholder": true
+ "metadata": { "module": "防护设置", "moduleKey": "protection-setting", "placeholder": true },
+ "data": {
+   "testCases": [
+     { "id": "strategy-template", "name": "策略模板", "menuPath": [...],
+       "steps": [ { "step": "...", "action": "navigateViaMenu" } ] }
+   ]
+ }
```

## 接口设计（TS 改动点）

### 1. inner-api-compliance-testing.config.ts

```ts
// ApiComplianceRawConfig / ApiComplianceRuntimeConfig：
data: {
    rule: ApiComplianceRuleConfig;
-   templates: ApiComplianceTemplateConfig[];
+   testCases: ApiComplianceTemplateConfig[];
}

// 7 处取值同步：
//   rawConfig.data.templates.map(...)        → rawConfig.data.testCases.map(...)
//   apiComplianceConfig.data.templates.find/.filter（5 处）→ .data.testCases.*
// 导出常量名（API_COMPLIANCE_PRIMARY_TEMPLATE / API_COMPLIANCE_BUILTIN_TEMPLATES 等）不变，
// route/ops/page/mock 零改动。
```

### 2. routes/access-control/basic-access-control.route.ts

```ts
const CONFIG = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../config/access-control/basic-access-control.config.json'), 'utf-8')
) as {
-   templateName: string;
-   rule: { name: string; remark: string };
+   data: {
+       templateName: string;
+       rule: { name: string; remark: string };
+   };
};

- export const BASIC_AC_ROUTE_TEMPLATE = CONFIG.templateName;
- export const BASIC_AC_ROUTE_RULE = CONFIG.rule;
+ export const BASIC_AC_ROUTE_TEMPLATE = CONFIG.data.templateName;
+ export const BASIC_AC_ROUTE_RULE = CONFIG.data.rule;
```

### 3. agent/utils/project-scaffolder.ts

生成的占位 config 模板改为统一骨架：

```ts
{
    _docs: {
        description: `${moduleName} 模块的占位配置，由 Agent 项目脚手架自动生成`,
        testCases: '通用冒烟用例占位：进入页面 → 等待加载 → 验证关键操作入口存在。实际字段需根据页面 DOM 补充',
    },
    metadata: { module: moduleName, moduleKey, placeholder: true },
    data: {
        testCases: pages.map((p) => ({
            id: p.key, name: p.title, menuPath: p.menuPath,
            steps: [ {step, action: 'navigateViaMenu'}, {step, action: 'expectLoaded'}, {step, action: 'expectPrimaryActionsVisible'} ],
        })),
    },
}
```

`project-scaffolder.spec.ts:80-81` 断言同步：`config.pages[0].smokeTestCases` → `config.data.testCases[0].steps`。

## 输入输出与错误处理

- 配置加载沿用现有机制（`loadJsonConfig` / `JSON.parse`），文件缺失或 JSON 非法即抛错，行为不变。
- 结构约定由 `_docs.description` 与本 specs 承载，不引入运行时 schema 校验库（超出本任务范围）。
- `metadata.placeholder: true` 的 config 仅作导航/冒烟占位，无代码消费，迁移为纯 JSON 改写。

## 测试策略

1. `npx tsc --noEmit`：类型注解保证 route/config.ts 取值与新结构一致。
2. `npx playwright test agent --workers=1 --reporter=list`：脚手架 spec 断言新结构（防回退）。
3. `npx playwright test inner-api-compliance-testing.spec access-control.spec --list`：收集即执行模块级配置加载，验证 JSON 路径与取值无异常。
4. 实跑 `inner-api-compliance-testing.spec.ts --workers=1`（不加 --reporter=list）：端到端验证 `templates` → `testCases` 改名无回归。
