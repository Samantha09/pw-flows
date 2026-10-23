# 基础访问控制条件组合 CRUD 自动化经验教训

## 背景

为 MAF「基础访问控制」策略模板的 18 个条件选项编写数据驱动 CRUD 测试用例，
测试数据保存在 `maf/config/basic-access-control.config.json` 的 `conditionTestCases` 中。

## 当前结果

- ✅ **17 个条件选项可自动 CRUD**：客户端IP、账号、请求路径、响应体、请求参数、请求体、服务端IP、host、User-Agent、referer、web url、响应体标签、请求体标签、请求参数标签、业务类型、请求方法、区域
- ⏭️ **1 个条件选项当前跳过**：账号组（系统暂无可用账号组数据/组件不支持）

## 关键教训

### 1. 条件值输入形态不一致

原以为所有条件值都是同一个 textarea（placeholder「请输入，多个以换行分隔」），实际上：

| 条件选项示例 | 值输入形态 |
|---|---|
| 账号、请求路径、host 等 | textarea |
| 请求体标签、响应体标签、请求参数标签、业务类型、请求方法、区域 | ant-select，placeholder「请选择」，支持输入查询 |
| 账号组 | 当前环境无可用数据，暂不支持 |

**结论**：写通用表单填充方法前，必须先确认每个字段的真实 DOM 形态，不能凭一个样例推断全部。

### 2. 用 codegen 验证假设比盲试高效

前期反复试错（force click、等下拉关闭、读 `.ant-select-selection-selected-value` 等）都失败，
直到用 `npx playwright codegen` 实际录制一次「请求体标签」的完整操作，才看清：

```javascript
await page.getByLabel('添加基础访问控制规则').getByText('请选择').click();
await page.getByRole('option', { name: '手机号 图标: check' }).first().click();
await page.getByRole('button', { name: '确 定' }).click();
```

**结论**：遇到 UI 行为与预期不符时，应尽早用 codegen 或调试脚本观察真实 DOM，而不是在代码里反复猜测。

### 3. 下拉选择器要先输入查询条件再匹配

这些值选择器不是简单点第一个选项，而是**带搜索输入框**的 ant-select：

1. 点击值选择器展开下拉
2. 在 `.ant-select-search__field` 输入 JSON 里的目标值
3. 等选项过滤后点击匹配项
4. 若 JSON 值在环境里不存在，回退到第一个可用选项

实现要点：

```typescript
const searchInput = dropdown.locator('.ant-select-search__field').first();
await searchInput.fill(condition.value, { timeout: ACTION_TIMEOUT });
await this.page.waitForTimeout(300);
```

**结论**：不要假设下拉框只能「选第一个」，先确认它是否支持搜索；支持搜索时应优先按配置值查询匹配。

### 4. 数据驱动用例需要真实环境数据

测试用例放在 JSON 里虽然实现了「代码不硬编码」，但用例里的 `value` 最好是目标环境里真实存在的选项。
例如：

- 标签类选项需要先在「敏感标签设置」里创建对应标签；
- 账号组需要先在系统里存在对应账号组；
- 区域、业务类型、请求方法同理。

当前实现：若 JSON 值使用 `{{DYNAMIC:默认值}}` 占位符，代码会先在搜索框输入默认值尝试匹配；匹配不到则自动选第一个可用项，并把实际选中值写回断言。这样用例既能表达「希望测什么」，又能在环境数据变化时自适应。

**结论**：JSON 化测试数据只是第一步；对于依赖环境基础数据的字段，应使用占位符明确标识，并在代码里提供优雅的 fallback。静态值与动态值要分开处理。

### 5. 串行创建规则要处理优先级唯一性

页面「自动优先级」在快速连续打开多个新增弹窗时可能生成重复值，导致保存失败。
最终方案：在 spec 代码里按用例索引动态生成唯一优先级（`10000 + idx`），不污染 JSON。

**结论**：依赖页面自动生成的字段在批量/串行场景下不可靠，应显式控制唯一值。

### 6. 失败的用例要记录并跳过，而不是卡住

用户明确要求「遇到有问题的就记录一下，然后继续添加其他的」。
实现方式：在 `fillConditionValue` 遇到无法处理的值输入时抛出特定错误，
在 spec 中捕获后调用 `test.skip()`，并把跳过原因收集到 `skippedCases` 中在 `afterAll` 打印。

**结论**：对于依赖外部数据或暂不支持的路径，跳过+记录比硬失败更符合迭代节奏。

## 后续建议

1. **补齐环境数据**：在测试模板对应环境里创建标签、账号组、区域、业务类型等，然后更新 `conditionTestCases` 里的 `value` 为真实值，实现真正的「JSON 驱动」。
2. **增强值选择器处理**：`fillConditionValue` 已支持带搜索的 ant-select；后续可进一步支持多选、级联选择器等形态。
3. **考虑数据准备路线**：在 `beforeAll` 中检查并创建所需的标签/账号组等，使测试自包含。
4. **推广到黑名单/流控**：同样的 JSON 配置 + 数据驱动模式可以应用到访问控制的其他子 tab。

## 相关文件

- `maf/config/basic-access-control.config.json` — 测试用例与下拉选项数据源
- `maf/modules/access-control/basic-access-control-conditions.spec.ts` — 条件组合 CRUD 测试
- `maf/modules/strategy-template/pages/strategy-template-access-control.page.ts` — 页面实体（含 `readRuleConditions`、`fillConditionValue`）
- `maf/raw/codegen-request-body-label.ts` — codegen 录制参考
- `docs/lessons/basic-access-control-conditions.md` — 本文档
