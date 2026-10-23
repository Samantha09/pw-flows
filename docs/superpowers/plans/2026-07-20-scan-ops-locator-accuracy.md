# scan-ops 定位器与 ops 生成质量优化

## 背景

`scan-ops` LLM 模式在 `risk-warning` 页生成的定位器和 ops 经 `main-demo` 路线实际运行验证后，暴露出多处准确率问题：

- `searchInput` 命中隐藏的 Ant Select 搜索字段（`.ant-select-search__field`），该区域内没有可见的普通文本输入框，导致 `fill` 超时。
- `openAdvancedSearch` 点击后会弹出抽屉，遮罩层阻断后续操作，但生成的 ops 未处理抽屉生命周期。
- 内层 Tab（告警列表/忽略记录/威胁IP/脆弱性列表）的定位器被外层 Tab 或统计块遮挡，点击被拦截。
- 旧占位函数（`searchByKeyword`、`clickAddButton` 等）因名称不匹配而残留。
- 搜索操作被拆分为 `fillSearchKeyword` + `openCommonSearch`，语义碎片化，未合并为模板风格的 `searchByKeyword(page, keyword)`。

根本原因三层：
1. **DOM 提取层**：未向 LLM 充分标记元素可见性、Tab 嵌套层级、抽屉归属等关键上下文。
2. **Prompt 层**：对选择器构造的指导不足，未明确排除隐藏 input、未要求区分嵌套 Tab、未要求合并搜索步骤。
3. **合并层**：只按函数名替换占位，未清理未匹配占位，也未做语义合并。

本计划聚焦 `risk-warning` 页，先让 scan-ops 在该页生成更准确的定位器和 ops，验证通过后再推广到类似 Ant Design Pro 页面。

## 目标

- 让 `risk-warning` 页生成的 `searchInput`、各 Tab 定位器在实际运行中可点击、可填写。
- 让 `.ops.ts` 中的搜索操作语义更贴近模板（优先生成 `searchByKeyword`）。
- 清理本轮未匹配到的旧占位函数，避免文件里残留 `// TODO`。
- 保持非占位手写实现不被覆盖。

## 方案

1. **增强 DOM 提取**：为元素增加 `tabBarContextClass`、`isInDrawer` 等字段，排除遮罩层，区分 Tab 组。
2. **强化 LLM Prompt**：
   - 明确排除隐藏 input、遮罩层。
   - 要求外层 Tab 使用 Tab 栏范围，内层 Tab 使用 `.ant-tabs-tabpane-active .ant-tabs-nav-scroll` 精确限定到当前激活面板。
   - 不要依赖 `page-audit-warning-list` 等页面级容器类，因为它不一定包裹所有内层 Tab 组。
   - 合并搜索步骤为 `searchByKeyword`。
3. **改进合并逻辑**：删除未匹配到的占位函数。
4. **同步规则引擎**：排除 `.ant-select-search__field` 作为搜索输入框。
5. **生成后清理**：本轮旧生成函数与新函数名称冲突时，手动删除旧版重复函数/定位器，保持文件整洁。

## 涉及文件

- `agent/utils/dom-extractor.ts`
- `agent/prompt/scan-ops/scan-ops.prompt.ts`
- `agent/utils/scan-ops-merger.ts`
- `agent/utils/scan-ops-rule-engine.ts`
- `agent/utils/dom-extractor.spec.ts`
- `agent/utils/scan-ops-merger.spec.ts`
- `agent/prompt/scan-ops/scan-ops.prompt.spec.ts`
- `demo-apps/aisecgw-demo/routes/main-demo.route.ts`
- `demo-apps/aisecgw-demo/modules/real-time-protection/risk-warning/risk-warning.page.ts`（生成文件，本地清理）
- `demo-apps/aisecgw-demo/modules/real-time-protection/risk-warning/risk-warning.ops.ts`（生成文件，本地清理）

## 验证

1. `npx tsc --noEmit`
2. `npx playwright test agent/utils/dom-extractor.spec.ts agent/utils/scan-ops-rule-engine.spec.ts agent/utils/scan-ops-merger.spec.ts agent/prompt/scan-ops/scan-ops.prompt.spec.ts --workers=1 --reporter=list`
3. `npx tsx agent/cli.ts scan-ops --target risk-warning`
4. `npx playwright test demo-apps/aisecgw-demo/routes/main-demo.spec.ts --workers=1`

## 结果

- 单元测试：41 个全部通过。
- `risk-warning` scan-ops LLM 模式成功生成新定位器和 ops。
- `main-demo` 路线通过，外层 Tab、异常行为告警内层 Tab、API 合规性告警内层 Tab 均能正常切换。

## 风险与回滚

- `DomElementInfo` 新增字段均为可选，不会破坏 `page-view.ts`、`page-miner.node.ts` 等现有消费者。
- 合并器删除未匹配占位属于破坏性变更，但仅影响 `demo-apps/` 下被 `.gitignore` 的生成文件，不会误删手写代码（非占位函数会被保留）。
- 若 LLM 仍生成不理想，可通过继续收紧 prompt 或回滚本次修改。
- 回滚方式：
  ```bash
  git checkout -- agent/utils/dom-extractor.ts \
    agent/utils/scan-ops-rule-engine.ts \
    agent/utils/scan-ops-merger.ts \
    agent/prompt/scan-ops/scan-ops.prompt.ts
  ```
  并删除对应新增的单测修改。
