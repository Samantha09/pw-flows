# config 目录 JSON 统一为三段式骨架与 testCases 用例结构

## 背景

`demo-apps/aisecgw-demo/config/` 下 7 个 JSON 目前存在三种结构：

| 类型 | 文件 | 顶层形态 | 用例组织 |
| --- | --- | --- | --- |
| A. 脚手架占位 ×5 | protection-setting / business-setting / main-analysis / real-time-protection / system-manage | `{ _docs, module, moduleKey, pages[], placeholder }` | `pages[].smokeTestCases[{step,action}]` |
| B. 三段式 ×1 | inner-api-compliance-testing | `{ _docs, metadata, data }` | `data.templates[]`（含 id/name/category/ruleForm/traffic） |
| C. 顶层平铺 ×1 | basic-access-control | `{ _docs, templateName, rule, conditionTestCases }` | `conditionTestCases[{option,operator,value}]` |

用户要求：**所有测试用例 config 统一为一套相同结构，用例层面也尽可能保持一致**。

已确认决策（AskUserQuestion + 用户补充）：

- 顶层采用**三段式骨架**（`_docs`/`metadata`/`data`），以 inner-api-compliance-testing 为基准。
- `data` 内部统一为「**模块级共享数据字段 + `testCases[]` 用例集合**」，用例元素必含 `id` + `name`，用例特定字段（ruleForm/traffic/menuPath/条件组合等）保留各自语义。

调研结论：

- `data.templates` 消费点集中在 `inner-api-compliance-testing.config.ts`（7 处取值 + 2 个类型），导出常量名（`API_COMPLIANCE_BUILTIN_TEMPLATES` 等）可保持不变，route/ops/page 零改动。
- demo-apps 的 `conditionTestCases` **无代码消费**（maf 的 `basic-access-control-conditions.spec.ts` 读的是 `maf/config/` 下自己的副本，maf 资产不动）。
- `agent/utils/project-scaffolder.ts:480-488` 是 A 类占位结构的**生成源头**，其 spec（`project-scaffolder.spec.ts:80-81`）断言 `pages[0].smokeTestCases`；统一结构必须同步改脚手架，否则下次生成新模块又回到旧结构。

## 目标

- 7 个 config JSON 统一为 `_docs` + `metadata` + `data` 三段式顶层骨架。
- `data` 内部：共享数据字段（如 `rule`、`templateName`）+ `testCases[]` 用例集合；用例元素必含 `id`（英文标识）+ `name`（中文名）。
- 脚手架生成模板同步为新结构。
- 引用代码同步调整，类型检查与 agent 测试通过，已有路线无回归。

## 范围

- `demo-apps/aisecgw-demo/config/` 下 7 个 JSON。
- 代码：`inner-api-compliance-testing.config.ts`、`routes/access-control/basic-access-control.route.ts`、`agent/utils/project-scaffolder.ts` + `agent/utils/project-scaffolder.spec.ts`。
- **不动**：`maf/` 全部（含 `maf/config/basic-access-control.config.json` 及其 spec）；各用例的业务字段内容（ruleForm/traffic/conditions 等）不重构、不改名。

## 统一结构

```json
{
  "_docs": {
    "description": "配置用途一句话描述",
    "...": "各模块自定义的字段/约定说明（保留现有内容）"
  },
  "metadata": {
    "module": "模块中文名（必填）",
    "moduleKey": "模块目录名（必填）",
    "feature": "页面/功能标识（页面级 config 必填；模块级占位 config 省略）",
    "placeholder": false
  },
  "data": {
    "...": "模块级共享数据（可选，如 rule/templateName）",
    "testCases": [
      { "id": "英文标识", "name": "中文名", "...": "用例特定字段" }
    ]
  }
}
```

## 文件结构（迁移明细）

1. **inner-api-compliance-testing.config.json**：`metadata` 补 `moduleKey`/`placeholder: false`；`data.templates` → `data.testCases`（元素字段不变）；`data.rule` 保留为共享数据。
2. **basic-access-control.config.json**（demo-apps）：新增 `metadata`（module=访问控制，moduleKey=access-control，feature=basic-access-control，placeholder=false）；`templateName`/`rule` 移入 `data`；`conditionTestCases` → `data.testCases`，每条补 `id`（英文 kebab，如 `client-ip`）与 `name`（取 option 文本，如 `客户端IP`）。
3. **5 个占位 config**：`module`/`moduleKey` 收进 `metadata` 并补 `placeholder: true`；`pages[]` 拍平为 `data.testCases[]`：`{ id: page.key, name: page.title, menuPath, steps }`，其中 `smokeTestCases` 改名 `steps`（元素 `{step, action}` 不变）；删除顶层 `placeholder`。
4. **agent/utils/project-scaffolder.ts**：生成的占位 config 模板同步为三段式 + `data.testCases[{id,name,menuPath,steps}]`；`project-scaffolder.spec.ts` 断言同步。

## 任务分解

1. 改 2 个有代码引用的 JSON（inner-api-compliance-testing、basic-access-control），同步补全 `_docs` 缺失的字段说明（`closedLoop`/`ruleParams`/`validations`/`category` 等，内容见 specs 字段说明节）。
2. 改 5 个占位 JSON（`_docs` 同步补 `description` 与 `testCases` 说明）。
3. `inner-api-compliance-testing.config.ts`：类型与取值 `templates` → `testCases`（导出名不变）。
4. `basic-access-control.route.ts`：取值改 `CONFIG.data.*`，类型注解同步。
5. `project-scaffolder.ts` + 其 spec：生成模板与断言同步。
6. 验证：`npx tsc --noEmit` → `npx playwright test agent --workers=1 --reporter=list` → `playwright --list` 收集 demo-apps 相关 spec → 实跑 inner-api-compliance-testing 子路线。
7. 提交。

## 验收标准

1. 7 个 JSON 均为三段式结构，`data` 内用例集合统一为 `testCases[]` 且元素含 `id`/`name`。
2. `npx tsc --noEmit` 通过。
3. `npx playwright test agent --workers=1 --reporter=list` 通过（脚手架 spec 断言新结构）。
4. `npx playwright test inner-api-compliance-testing.spec access-control.spec --list` 收集成功（触发模块级配置加载）。
5. `npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/inner-api-compliance-testing.spec.ts --workers=1` 通过（不加 --reporter=list），证明 `templates` → `testCases` 改名无回归。
6. basic-access-control 取值正确性由 tsc 类型注解 + `--list` 收集 + route 代码审阅保证；如需实跑 access-control 总路线另行安排。

## 回滚方案

改动集中在 7 个 JSON + 4 个 TS 文件，`git revert` 对应提交即可；均为结构迁移与字段改名，无业务逻辑变化，回滚不影响已稳定用例。
