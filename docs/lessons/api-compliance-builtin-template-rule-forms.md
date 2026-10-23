# API合规 内置模板规则表单排查经验教训

## 背景

为「API合规」策略模板的 13 个内置模板补齐规则创建用例（目标只有两个：规则正确创建、发流量后安全审计正确产生日志）。
首轮全量 11/13 通过，`凭证长期生效` 与 `涉敏API存在资源未限速` 两个模板提交弹窗不关闭且**没有任何内联错误文案**，本文记录这两个案例的排查过程与结论。

涉及文件：

- `demo-apps/aisecgw-demo/modules/protection-setting/inner-api-compliance-testing/inner-api-compliance-testing.page.ts`
- `demo-apps/aisecgw-demo/modules/protection-setting/inner-api-compliance-testing/inner-api-compliance-testing.ops.ts`
- `demo-apps/aisecgw-demo/config/inner-api-compliance-testing.config.json`

## 关键教训

### 1. 表单校验失败可以完全没有错误文案 —— dump 当前表单值是破局关键

两个模板提交失败时，`.ant-form-explain`、`.ant-form-item-has-error`、`.ant-message` toast **全部为空**，弹窗只是安静地不关闭。没有线索就无法定位。

**正确做法：** `submitModal` 在弹窗未关闭时，除收集错误文案外，必须 dump 每个 form-item 的**当前值**（input/textarea 值、select 已选标签、switch 状态），把「用户眼里表单长什么样」打印出来：

```typescript
// readModalFormValues：逐 form-item dump label + input 值 + select 已选标签 + switch 状态
// 失败报错形如：
// submitModal 提交后弹窗未关闭（校验未通过）。错误：无；错误项：无；提示：无；
// 表单值：... | 凭证生效期: triggerFrequencyTime="90" triggerFrequencyTimeUnit="5" | ...
```

凭证长期生效 正是靠这个 dump 发现填了 `90`，而产品校验要求 **凭证生效期 1-30 天**（改为 30 即通过）。这类「范围/格式」校验失败后文案可能在 tooltip 或根本不渲染，自动化只能靠自己留证据。

### 2. 「敏感数据标签」不是普通下拉，是 分类 select + TreeSelect 树选多选 组合

涉敏API存在资源未限速 的「敏感数据标签」form-item 里有两个控件（`ant-input-group-compact`）：

1. 分类单选 select：选项为「数据类型 / 敏感等级」（要先选「敏感等级」，其下才有标签；「数据类型」下标签列表为空）；
2. 标签多选：**TreeSelect**（class 为 `ant-select-tree-dropdown`），选项是树节点（1级/2级/3级/4级/5级 分组 + 企业单位名称、中文姓名、身份证 等叶子），**没有** `.ant-select-dropdown-menu-item` / `.ant-select-item-option` 元素。

通用 `pickSelectOption`（找 menu-item 点第一个）在这里找不到任何选项，提交自然校验失败。

**正确做法：** 配置里分两个字段描述这个组合：

```json
{ "kind": "select", "label": "敏感数据标签", "selectIndex": 0, "value": "敏感等级" },
{ "kind": "multiSelect", "label": "敏感数据标签", "selectIndex": 1, "pickFirstAvailable": true }
```

`selectIndex` 指定操作 form-item 内第几个 select；`pickFirstAvailable` 让多选自动点选前几个可用项。

### 3. TreeSelect 叶子节点点标题不选中，必须点复选框

普通多选点 `.ant-select-dropdown-menu-item` 即选中；TreeSelect（treeCheckable 模式）点 `.ant-select-tree-node-content-wrapper`（标题）**不会勾选**，必须点节点的 `.ant-select-tree-checkbox`。

叶子定位（排除分组节点与禁用节点）：

```typescript
const treeLeaves = dropdown
    .locator('li[role="treeitem"]:not(:has(ul))')            // 无子 ul 的才是叶子
    .filter({ hasNot: page.locator('.ant-select-tree-checkbox-disabled') })); // 1级/5级 等空分组复选框禁用
await treeLeaves.nth(i).locator('.ant-select-tree-checkbox').first().click();
```

### 4. TreeSelect 按 Escape 会撤销全部勾选 —— 收起下拉只能点弹窗标题区

实测验证（探查 spec 先后读取已选标签）：

- 勾选后下拉未关时，select 框里标签为 `["企业单位名称","中文姓名"]`；
- 按 `Escape` 关闭下拉后，标签变成 `[]` —— **勾选被整体撤销**。

这与普通多选下拉行为完全不同（普通多选 Escape 只关下拉、保留选中）。

**正确做法：** 任何多选（尤其 TreeSelect）勾选完成后，收起下拉统一用「点击弹窗标题区（`.ant-modal-header`）」的方式，这也是 明文密码 模板已验证的模式；**不要按 Escape**。route 层 catch 恢复现场时按 Escape 关弹窗是另一回事，不冲突。

### 5. 探查未知表单/下拉的固定手法

maf 里没有这 12 个模板的表单参考实现，全靠对运行环境探查：

1. `readModalFormStructure()` dump 弹窗每个 form-item 的 label、控件类型、元素 id —— 确定配置怎么写；
2. 对交互异常的下拉，用一次性 `_debug.spec.ts` 点开下拉后 dump **原始 outerHTML** —— TreeSelect 就是这样现形的（innerText 只能看到文本拼接，看不出树结构）；
3. 对「值是否生效」存疑时，在关键操作前后 dump select 框的已选标签对比 —— Escape 撤销勾选就是这样实证的。

探查 spec 用完即删，结论沉淀到 page 方法与教训文档。

### 6. 开关启用后等 2 秒再发流量（用户经验）

模板「启用/告警」开关下发后规则在网关侧不是立即加载的。开关点完立刻发流量可能不命中（表现为审计查不到对应记录，误以为是日志问题）。

**正确做法：** 开关启用后 `waitForTimeout(2_000)` 再发流量。

### 7. 审计日志可以放到最后统一校验，但匹配必须精确到单次请求

最初是逐模板「发流量 → 立即查审计」，每个模板要多跳两次页面（审计页往返）。改成全部模板发完流量后**末尾统一校验**的前提是：每条审计记录能精确归属到某个模板的某次发送，否则同应用同路径的记录会互相误匹配。

精确匹配三要素（安全审计「全部」tab 行文本）：

1. 应用名（行过滤）；
2. 空格归一化后包含 `方法+路径`（如 `POST/api-compliance/mock/order/create`，行内不含 query）；
3. 行内秒级时间戳落在 `发送时间 ±5s` 窗口内（容忍时钟偏差；模板发送间隔 >10s，窗口不重叠）。

```typescript
await auditPage.expectRequestRecordInAllLogs(appName, sendTime, `${method}${path}`, { timeout: 15_000 });
```

## 结论

- 没有错误文案的校验失败，靠自己 dump 表单当前值定位；
- antd-vue 的组合控件（select + TreeSelect）不能按普通下拉处理：树叶点复选框、收起用点标题区、禁用/分组节点要过滤；
- 探查先行（结构 dump → 原始 HTML dump → 操作前后值对比），把不确定性消灭在写配置之前；
- 发流量前给规则加载留 2s；审计校验末尾统一做、按请求级时间窗精确归属。
