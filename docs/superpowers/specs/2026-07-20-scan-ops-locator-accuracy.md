# scan-ops 定位器准确率优化设计

## 问题分析

`scan-ops` 生成质量差的三层原因：

1. **DOM 摘要不足**：LLM 看不到元素是否可见、属于哪个 Tab 组、是否在抽屉内。
2. **Prompt 指导弱**：未明确禁止隐藏 input、未要求 Tab 选择器精确、未要求合并搜索语义。
3. **合并策略保守**：只替换同名占位，残留大量旧占位函数。

## 设计

### 1. DOM 提取增强

在 `DomElementInfo` 中新增：

- `tabBarContextClass?: string`：最近 Tab 栏容器父级的 class，用于区分不同 Tab 组。
- `isInDrawer?: boolean`：是否在 `.ant-drawer` 容器内。

排除：

- `.ant-drawer-mask`、`.ant-modal-mask`、`.ant-modal-wrap` 等遮罩层不加入 `elements`。

### 2. Prompt 增强

在 `buildScanOpsPrompt` 中补充：

- 禁止选择 `visible: false`、`ant-select-search__field`、遮罩层。
- 外层 Tab 选择器使用 Tab 栏范围，可结合 `tabBarContextClass` 作为辅助上下文。
- 内层 Tab 选择器必须使用当前激活的 Tab 面板限定：
  - `.ant-tabs-tabpane-active .ant-tabs-nav-scroll div[role=tab]:has-text("...")`
  - 不要依赖 `page-audit-warning-list` 等页面级容器类，因为它不一定包裹所有内层 Tab 组。
- 抽屉操作单独命名，不要混入普通页面操作。
- 搜索操作合并为 `searchByKeyword(page, keyword)`，先 fill 再 click。

### 3. 合并器增强

`mergeOps` 增加清理逻辑：

- 扫描现有 `.ops.ts` 中所有导出 async 函数。
- 若函数仍是占位实现且本轮未生成同名函数，则删除。
- 非占位函数保留。

### 4. 规则引擎同步

`findSearchInput` 排除类名包含 `ant-select-search__field` 的 input。

### 5. 生成后清理

当旧生成函数与新函数语义重复但名称不同时（例如 `switchToAlarmList` vs `switchToAlarmListTab`），在本地生成文件中删除旧版重复项，避免定位器冗余和选择器冲突。

## 接口不变

- `DomElementInfo` 新增字段均为可选。
- `extractDomInfo` 签名不变。
- `buildScanOpsPrompt` 签名不变。
- `mergeOps` / `mergePageEntity` 签名不变。

## 测试策略

- 单元测试覆盖 DOM 提取新字段、Prompt 关键字、合并器清理逻辑。
- 集成测试：对 `risk-warning` 跑 scan-ops LLM 模式后，运行 `main-demo` 路线验证 ops 可执行。
- 期望结果：
  - 外层 Tab 切换成功。
  - 异常行为告警内层 Tab（告警列表/忽略记录/威胁IP）切换成功。
  - API 合规性告警内层 Tab（脆弱性列表/忽略记录）切换成功。
