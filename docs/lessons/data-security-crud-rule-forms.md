# 数据安全（数据脱敏/数据泄露）规则 CRUD 经验教训

## 背景

为「数据脱敏」「数据泄露」两个 tab 补规则 CRUD 用例（新增 → 断言出现 → 删除 → 断言消失）。
两个 tab 结构完全不同：数据脱敏是平铺规则表（页面级「添加」弹窗），数据泄露是账号安全式
风险行表（行「设置」抽屉内增删子规则）。最终全部通过（脱敏 1 用例 + 泄露 3 风险行）。

涉及文件：

- `demo-apps/aisecgw-demo/config/protection-setting/data-{masking,leakage}.config.json`
- `demo-apps/aisecgw-demo/modules/protection-setting/inner-data-{masking,leakage}/*.{config,page,ops}.ts`
- `demo-apps/aisecgw-demo/routes/protection-setting/inner-data-{masking,leakage}.{route,spec}.ts`
- 探查：`routes/protection-setting/data-security-form-discovery.spec.ts`

## 页面结构结论（2026-07-22 探查实证）

- 数据脱敏：14 条内置规则（不是 28——固定列副本让 `tr.ant-table-row` 数翻倍，见教训 1），
  列头 规则名称/默认算法/示例/来源/启用状态/告警/操作，行操作 编辑/删除，**无设置抽屉**；
  页面级「添加」弹窗：规则名称(id=name 必填)/敏感标签(id=labelCode 必填单选)/算法来源(radio
  默认「选择已有算法」)/已有算法(id=algId 必填单选，选项级联自敏感标签)/原始数据样例(id=testData)/
  脱敏样例(自动计算)/启用状态(switch 默认开)/告警(switch 默认关)。
- 数据泄露：3 风险行（API响应内容敏感数据泄露/文档敏感数据泄露/OCR图片敏感数据泄露检测），
  账号安全式列头，行操作「设置」抽屉（列头 规则内容/风险等级/操作，内有「添加」链接）。
  抽屉添加弹窗公共字段：规则描述(textarea)/风险等级(必填单选 低/中/高)/敏感数据标签(分类
  select+TreeSelect)/白名单(radio 永久生效默认)/生效时间(radio 永久生效默认)；
  **文档/OCR 行额外多一个必填「核心数据标签」下拉**（选项级联自敏感数据标签）。

## 关键教训

### 1. antd 固定列副本会让行数统计翻倍

数据脱敏表带固定列，DOM 里主表 + fixed 副本各渲染一份行，直接数 `tr.ant-table-row`
得到 28 行（实际 14 条规则），且 fixed 副本行文本只有操作列（探查 dump 里后 14 行"空行"）。
行快照/计数一律按 `data-row-key` 去重（副本与主表同 key）。

### 2. 按 label 定位 form-item 会撞上同文 radio —— 有 id 一律用 id

数据脱敏弹窗的「算法来源」form-item 里有 radio 文案「选择已有算法」，
`filter({ hasText: '已有算法' })` 先命中它（DOM 序在前），导致找「已有算法」下拉时
拿到的是 radio 容器，`.ant-select` 不存在而超时。

**正确做法：** ruleForm 字段优先配 `id`（探查时记录控件 id：name/labelCode/algId/testData），
`ruleFormFieldContainer` 本身支持 id 优先——配置时就不要退到 label。

### 3. 「敏感数据标签」必须先选分类「敏感等级」，树才有选项

（`api-compliance-builtin-template-rule-forms.md` 教训 2 的跨模块复验）
本次数据泄露首轮只配了树选字段，文档/OCR 行树打开为空（poll 8s 超时）。
补上分类字段后三行全通过：

```json
{ "kind": "select", "label": "敏感数据标签", "selectIndex": 0, "value": "敏感等级" },
{ "kind": "multiSelect", "label": "敏感数据标签", "selectIndex": 1, "pickFirstAvailable": true }
```

### 4. 级联树在分类变更后会重渲染吞点击 —— 点选 + 已选校验要整体重试

补了分类字段后仍偶发「点了复选框但已选=0」（API响应行和 OCR 行都出现过，非特定行）。
根因：选分类「敏感等级」触发树级联刷新，正在点击的节点被重渲染，点击落空。

**正确做法：** `pickFirstAvailableMultiOptions` 把「开下拉 → 点选 → 收起 → 读已选标签」
包成一轮，已选=0 就整体重试（最多 2 轮）。两轮后三行 100% 通过
（首轮失败率约 50%，二轮全部补救成功）。

### 5. 抽屉「规则内容」列不展示规则描述 —— 新增断言用 data-row-key diff

（明文密码教训 5 的复验）首轮用规则描述文本（`自动化测试规则{{runId}}`）断言新行出现，
失败：抽屉行的规则内容列是规则类型摘要，不含描述。

**正确做法：** 创建前后 `drawerRuleKeys()` 取差集得新行 key，断言该 key 行可见，
删除也按 key（描述文本只用于日志锚点）。

### 6. 删除确认框两种形态兼容

数据脱敏页面级删除与泄露抽屉删除的确认组件不保证一致（Modal `.ant-modal-confirm` /
Popconfirm `.ant-popconfirm`）。`confirmDelete` 先等 Modal 确认框（2s），没有再找
Popconfirm 气泡，按「确 定|删 除|是|OK」匹配按钮，兜底点最后一个按钮。

### 7. 同 tab 不同风险行的弹窗字段可以不一样 —— 逐行探查，别想当然复用

数据泄露首行弹窗 5 个可见字段，文档/OCR 行多一个必填「核心数据标签」
（选项级联自敏感数据标签，不选标签时下拉为空）。只探首行就给全部行配同构表单，
必然在后两行翻车（本次实测如此）。全量行探查的教训与账号安全「漏 2 行」同源。

## 结论

- 有 id 用 id、分类先选「敏感等级」、key diff 断言与删除、固定列去重——全部来自既有
  教训文档的复用，本次的价值是验证它们跨模块成立；
- 新教训只有一条：级联树重渲染吞点击，点选轮要带已选校验整体重试；
- 弹窗字段逐行探查（form-discovery spec），同 tab 不同行字段可以不同。
