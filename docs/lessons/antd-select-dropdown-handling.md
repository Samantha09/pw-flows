# antd 下拉框处理经验教训（汇总）

## 背景

下拉框是表单自动化踩坑最集中的控件，教训横跨 API合规、数据安全、账号安全三个模块反复验证。
本文汇总所有下拉相关经验，**写任何新表单代码前先读这篇**。本条目的交互细节在各模块
教训文档（`api-compliance-builtin-template-rule-forms.md`、`data-security-crud-rule-forms.md`）
中有原始案例，此处为跨模块汇总版。

## 关键教训

### 1. 选项 class 双形态，一律用并集选择器

本产品（antd-vue 老版）选项渲染为 `.ant-select-dropdown-menu-item`，新版/部分是
`.ant-select-item-option`。手写代码只用后者会**永远等不到**——容器开了、文本肉眼可见，
但 `optionCount=0`（2026-07-22 API越权探针实证，连错 3 轮）。

**正确做法：** 永远用并集并排除禁用/空态：

```ts
'.ant-select-dropdown-menu-item:not([class*="disabled"]):not([class*="empty"]), ' +
'.ant-select-item-option:not([class*="disabled"]):not([class*="empty"])'
```

成熟实现见 `enabledSelectOptions`（inner-data-masking.page.ts）——**不要手写下拉点击，
复用引擎**。

### 2. 收起下拉只能点弹窗标题区，禁用 Escape

- Escape 会连带关闭整个弹窗（antd Modal `keyboard` 默认 true）——探针里 4 次 Escape
  后弹窗进入关闭动画，后续点击全部落空（2026-07-22 实证）；
- TreeSelect 下 Escape **撤销已勾选**（`treeselect-escape-reverts-selection` 记忆）；
- 下拉未收起就点提交，会误点遮挡处的其它元素（`antd-dropdown-blocks-modal-submit` 记忆）。

**正确做法：** 收起一律点 `.ant-modal-title`；提交前引擎自带 `collapseOpenDropdowns`。

### 3. TreeSelect 点叶子复选框，不点标题文字

点标题只展开/收起节点；勾选必须点叶子节点的 `.ant-checkbox` 或标题行（视版本），
收起用教训 2 的标题区点击。

### 4. 级联下拉：先填前置字段；点选要带已选校验整体重试

- 「敏感数据标签」必须先选分类「敏感等级」，树才有选项（API合规/数据泄露双实证）；
- 级联树在分类变更后**重渲染吞点击**（首轮失败率约 50%）——「开下拉→点选→收起→读已选」
  包成一轮，已选=0 整体重试（≤2 轮），两轮后 100% 通过；
- 探针也要**按引擎真实填写顺序**操作，不要"先抽所有下拉再回头重开第一个"——
  重复开合同一下拉的可靠性差（2026-07-22 API越权探针踩坑）。

### 5. dump/定位先过滤可见性，空选项先查隐藏

弹窗里常混有 CSS 隐藏的 form-item（如 ruleType/templateId/风险等级等隐藏字段），
DOM 里存在但卡片上不渲染。**隐藏 select 点了不会开下拉，选项永远是空**——
看到空选项先查可见性，别先怀疑级联/异步。

- `offsetParent !== null` 可判 `display:none`（风险等级实证）；
- `visibility:hidden`/0 高度字段 offsetParent 仍非空，需补 `getBoundingClientRect` 高度判定；
- 「风险等级」在创建卡片恒隐藏（选中应用+请求方式后仍 `visible:false`，有默认值），
  配置里不要填它。

### 6. 有 id 用 id，label 定位会撞同文 radio

「算法来源」radio 文案「选择已有算法」包含「已有算法」，hasText 过滤先命中 radio 容器。
探针要**同时记录 select 元素的 id**（如请求方式 `select#prefixMethod`），不只 input 的。

### 7. 重试 3 次仍失败 → 直接请用户 codegen 演示（用户约定 2026-07-22）

下拉/表单交互探查**重试 3 次仍失败，不要继续闷头试**，直接提示用户需要 codegen：

```bash
npx playwright codegen --ignore-https-errors --target javascript -o logs/xxx.mjs <控制台URL>
```

- 用户真人点一遍，产物（选择器 + 点击顺序）是最强 ground truth；
- **自签证书必须带 `--ignore-https-errors`**，否则初始导航即崩，窗口都不弹（第一次实踩）；
- 启动后 `osascript -e 'tell application "Chromium" to activate'` 把窗口提到前台；
- 用户关闭浏览器+Inspector 后产物才写入 `-o` 文件。

实证：API越权表单探针 3 轮失败（选项 class/重复开合/可见性），codegen 一次拿全
（`select#prefixMethod`、`getByRole('option')`、白名单选项带「图标: check」后缀）。

## 结论

- 下拉交互代码一律复用引擎（`createRuleWithForm`/`pickSelectOption`/`pickFirstAvailableMultiOptions`），
  探针手写也要抄引擎的选择器与收起方式；
- 空选项排查顺序：可见性 → 前置级联字段 → 选项 class 并集 → 异步轮询；
- 3 次还搞不定，codegen 让人来。
