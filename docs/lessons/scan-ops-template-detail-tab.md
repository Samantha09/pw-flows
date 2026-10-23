# scan-ops 模板详情页 tab 扫描经验教训

## 背景

为「数据脱敏/数据泄露/账号安全」tab 用 scan-ops 自动识别页面元素。这些 tab 不在菜单页里，
而在 `auto_strategy_template` 策略模板详情页内（菜单 → 防护设置 → 策略模板 → 搜索模板名 →
策略设置 → 详情页内 tab）。首轮扫描产物全部张冠李戴到「扫描防护」tab，连续多轮纠错后定位根因。

涉及文件：

- `agent/recorder/scan-ops.spec.ts`
- `agent/utils/template-detail.ts`（新增）
- `agent/utils/dom-extractor.ts`、`agent/utils/tab-explorer.ts`

## 关键教训

### 1. `extractDomWithTabs` 会遍历点击所有 tab 并停在最后一个 —— 交互趟全部跑错页面

`extractDomWithTabs`（tab-explorer.ts）的设计是"抽全量 DOM"：依次点击每个 tab（maxTabs=8）
采集 DOM，**结束后页面停在最后一个 tab**（本例为第 8 个「扫描防护」）。后续的交互趟
（开设置抽屉、开添加弹窗）就在这个错误 tab 上执行，抽屉/表单 dump 全是扫描防护的内容，
合并进 page/ops 的 getter 也都带错。

**正确做法：**

1. scan-ops 主流程改用 `extractDomInfo`（只抽当前视图 DOM，不点 tab）；
2. `clickTabByText` 本身无校验，点击后必须再断言 `.ant-tabs-tab-active` 的文本真的是目标 tab，
   不匹配就跳过该 target（防止静默扫错页）；
3. 任何"先点 tab 再交互"的工具，交互前都要有「当前激活 tab == 目标」的自检。

### 2. 模板详情页 tab 的导航：先按名开详情，再点 tab

config testCase 增加 `templateName` 字段，scan-ops 导航段检测到后走
`openTemplateDetailByName`（agent/utils/template-detail.ts）：
策略模板列表搜索框输入模板名 → 点行内「策略设置」→ 等「策略模板详情」标题 → 再 `clickTabByText`。
无 `templateName` 的 target 走原逻辑（向后兼容）。

### 3. 无设置抽屉的页面，表单交互趟也不能跳过

初版 `runGuidedPasses` 在「首行无设置入口」时直接 return，导致数据脱敏
（平铺规则表 + 页面级「添加」弹窗，无抽屉）的添加表单永远抽不到。

**正确做法：** 抽屉趟与表单趟解耦——抽屉打不开只跳过抽屉 dump；
表单趟自身带「抽屉内添加 → 页面级添加」两级回退，两种页面形态都能覆盖。

### 4. LLM 识别表单会张冠李戴，默认走确定性脚本（rule 模式）

`ruleForm` profile 让 LLM 抽添加弹窗字段，产物与真实弹窗完全不符（探针实证）。
同撞库探查的经验一致：**确定性 DOM dump（evaluate 直抽 .ant-form-item）比 LLM 稳定**。
用户决策（2026-07-22）：`AGENT_SCAN_MODE` 默认 `rule`，LLM 仅可选，产物需人工 review。

### 5. scan-ops 合并产物必须人工 review 后再用

merger 只增/改不删，旧轮错误产物（如在错误 tab 上合并的抽屉 getter）会一直残留。
本轮人工接管 inner-data-masking/inner-data-leakage 的 page/ops 时，
把误合并的抽屉 getter 清理掉，只留实证存在的元素。

## 结论

- 工具的行为假设（"抽 DOM 不会动页面"）必须读实现验证，不能凭名字猜；
- 多 tab 页面交互前断言激活 tab，是最便宜的防呆；
- 交互趟按页面形态解耦 + 逐级回退，比"一种页面一个流程"耐折腾；
- 表单结构识别走确定性探针，LLM 只兜底。
