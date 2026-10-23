# demo-app 策略模板测试用例设计文档

## 1. 背景与目标

`demo-apps/aisecgw-demo` 是 Agent 项目脚手架生成的示例项目，目前「防护设置 → 策略模板」页面仅包含占位实现：通过菜单进入页面后仅校验 `body` 可见。本文档定义如何将该页面升级为真实冒烟测试，并补充一个最小闭环的 CRUD 用例，为后续其他页面的测试补充建立模式。

**目标：**
- 策略模板 Page Entity 能够校验页面标题、表格、新增按钮、搜索框等核心元素。
- 模块总路线对策略模板页面执行冒烟级验证（进入 → 加载完成 → 核心操作入口可见）。
- 新增独立 spec，验证「新增策略模板 → 按名称搜索 → 删除清理」的最小闭环。

## 2. 范围

**在范围内：**
- `demo-apps/aisecgw-demo/modules/protection-setting/strategy-template.page.ts` 的升级。
- `demo-apps/aisecgw-demo/modules/protection-setting/strategy-template.ops.ts` 的新建。
- `demo-apps/aisecgw-demo/routes/protection-setting/strategy-template.spec.ts` 的新建。
- `demo-apps/aisecgw-demo/data/strategy-template.mock.ts` 的新建。
- `demo-apps/aisecgw-demo/routes/protection-setting/protection-setting.route.ts` 中策略模板步骤的增强。

**不在范围内：**
- 策略模板内部子页面（数据标签、提示词攻击等）的测试补充。
- 策略模板的编辑、启用/禁用、绑定应用等复杂操作。
- 对 maf 目录下现有稳定代码的修改。

## 3. 架构与组件

### 3.1 组件划分

| 组件 | 文件 | 职责 |
|------|------|------|
| Mock 数据 | `data/strategy-template.mock.ts` | 集中管理页面文案、表头、测试数据生成器，避免魔法字符串散落。 |
| Page Entity | `modules/protection-setting/strategy-template.page.ts` | 封装定位器、菜单导航、页面加载断言、核心操作入口断言。 |
| Ops | `modules/protection-setting/strategy-template.ops.ts` | 封装业务动作：新增、搜索、断言行存在、删除。 |
| Spec | `routes/protection-setting/strategy-template.spec.ts` | 编排用例：登录 → 新增 → 搜索 → 清理。 |
| 模块总路线 | `routes/protection-setting/protection-setting.route.ts` | 冒烟验证策略模板页面可正常进入且核心操作入口可见。 |

### 3.2 依赖关系

```
strategy-template.spec.ts
    ├── login (modules/_shared/auth.ts)
    ├── strategy-template.ops.ts
    │   ├── strategy-template.page.ts
    │   └── strategy-template.mock.ts
    └── strategy-template.mock.ts

protection-setting.route.ts
    └── strategy-template.page.ts
        └── strategy-template.mock.ts
```

### 3.3 与现有 maf 测试的关系

`maf/modules/strategy-template` 已包含完整录制版策略模板测试。demo-app 版在定位器与交互逻辑上参考 maf 实现，但保持更轻量：
- 不绑定具体 LLM 应用（绑定应用为空）。
- 不测试编辑、启用/禁用、详情页 Tab 切换。
- 使用 demo-app 自己的 `fixtures.ts` 与 `modules/_shared/auth.ts`。

## 4. 数据流

### 4.1 冒烟验证流程（模块总路线）

1. 通过菜单点击进入「防护设置 → 策略模板」。
2. 断言 URL hash 包含 `strategyTemplate`。
3. 断言页面根节点、标题栏、表格可见。
4. 断言「新增」按钮、搜索框可见。

### 4.2 CRUD 用例流程（独立 spec）

1. `beforeAll`：登录。
2. 生成唯一模板名称 `e2e_strategy_template_${Date.now()}`。
3. 调用 `addTemplate(name, desc)`：
   - 菜单进入页面。
   - 等待页面加载。
   - 点击「新增」。
   - 填写名称与描述。
   - 点击确定，等待弹窗关闭。
4. 调用 `searchTemplateByName(name)`：
   - 在搜索框输入名称并回车。
   - 等待表格 reload。
5. 调用 `expectTemplateRowExists(name)` 断言行可见。
6. `afterAll`：调用 `deleteTemplateIfExists(name)` 删除该模板。

## 5. 错误处理

- **定位失败**：所有 `expect` 均设置 5 秒超时，超时即失败，Playwright 会自动输出失败定位器信息。
- **弹窗未关闭**：提交表单后断言弹窗数量为 0，若未关闭则抛出错误。
- **清理失败**：`afterAll` 中执行删除，即使主用例失败也会尝试清理；若模板不存在则静默跳过。
- **表格 loading**：搜索后等待 `.ant-spin-spinning` 消失，再断言数据行或空状态可见。

## 6. 测试策略

### 6.1 类型检查

每次文件修改后运行：

```bash
npx tsc --noEmit
```

### 6.2 单元/集成测试

独立运行策略模板 spec：

```bash
npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/strategy-template.spec.ts --workers=1 --reporter=list
```

### 6.3 模块总路线回归

冒烟断言增强后，可运行：

```bash
npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/protection-setting.spec.ts --workers=1 --reporter=list
```

## 7. 命名与代码规范

- 类名：`ProtectionSettingStrategyTemplatePage`。
- Ops 函数：`addTemplate`、`searchTemplateByName`、`expectTemplateRowExists`、`deleteTemplateIfExists`。
- Mock 常量：`strategyTemplateMocks`。
- 文件命名：kebab-case，如 `strategy-template.mock.ts`。
- 注释使用中文，变量/函数使用英文。

## 8. 风险与假设

- **假设**：目标应用「策略模板」页面 DOM 结构与 maf 录制时一致，存在 `.page-risk-strategy`、`.t-commom-titlebar-box`、`.ant-table`、`.ant-input-search` 等稳定类名。
- **风险**：若应用版本升级导致 DOM 变化，定位器需同步调整。
- **风险**：`afterAll` 删除失败可能导致测试数据残留；计划在首次运行前检查并清理同名模板。

## 9. 验收标准

- [ ] `npx tsc --noEmit` 无错误。
- [ ] `strategy-template.spec.ts` 可独立运行并执行新增 → 搜索 → 删除流程。
- [ ] `protection-setting.route.ts` 对策略模板页面执行冒烟断言，不直接 `page.goto` 跳转。
- [ ] 所有新增/修改文件符合中文注释、英文命名的规范。
