# 测试用例数据流与自动生成流程图设计

## 目标

用一张单文件 HTML/SVG 流程图，向项目成员说明 `pw-flows` 中：
1. 测试用例的数据来源与自动生成机制；
2. 测试执行后的结果如何被采集、汇总并渲染成报告。

## 交付物

- 文件路径：`docs/flowcharts/test-case-data-flow.html`
- 形式：单文件 HTML，内嵌 SVG 流程图与少量说明文字，可离线用浏览器打开。

## 流程图结构

采用从左到右的 4 阶段综合流程图，阶段之间用带箭头的主干连线串联。

| 阶段 | 中文名称 | 说明 |
|---|---|---|
| 1 | 数据与配置源 | 存放测试数据、配置、共享 fixture 的位置 |
| 2 | 用例自动生成 | spec 如何读取配置并动态注册测试用例 |
| 3 | 测试执行 | Playwright 运行时的分层调用关系 |
| 4 | 结果采集与报告 | 自定义 reporter 如何输出 JSON + HTML 报告 |

## 关键节点与连线

### 阶段 1：数据与配置源

- `maf/config/*.json`
  - 示例：`basic-access-control.config.json`
  - 包含 `conditionTestCases` 数组、规则模板、字段合法值说明
- `maf/data/*.mock.ts`
  - 示例：`strategy-template-access-control.mock.ts`
  - 提供 TypeScript 类型、`createAccessControlRunId()`、`createAccessControlTempNames()` 等辅助函数
- `fixtures.ts`
  - 扩展 Playwright fixture，worker 级复用 `sharedContext` / `sharedPage`

### 阶段 2：用例自动生成

- `basic-access-control-conditions.spec.ts` 读取 JSON 配置
- `CONFIG.conditionTestCases.forEach(...)` 动态注册 `test()`
- 每个用例运行时：
  - `priorityForIndex(idx)` 生成唯一优先级
  - `ruleNameForOption(option)` 生成带 `runId` 的规则名
  - `{{DYNAMIC:默认值}}` 占位符在页面对象中解析为实际下拉选项
- 调用 `access-control.ops.ts` + 页面对象完成 CRUD

### 阶段 3：测试执行

- Playwright 按 `*.spec.ts` 调度
- `routes/*.route.ts` 编排多个 ops（只写顺序，不写细节）
- `modules/*/*.ops.ts` 执行原子页面操作
- `modules/*/*.page.ts` 封装选择器与断言
- 命中日志通过 `console.log` 输出到 stdout

### 阶段 4：结果采集与报告

- `reporting/reporter.ts` 实现 Playwright `Reporter` 接口
- 监听生命周期钩子：
  - `onBegin` / `onTestBegin` / `onStepBegin` / `onStepEnd`
  - `onStdOut`（解析命中记录）
  - `onTestEnd`（状态、错误、附件复制）
  - `onEnd`（汇总统计、写文件）
- 输出：
  - `reporting/output/report-data.json`
  - `reporting/output/index.html`（内嵌数据 + 4 种图表）
- HTML 报告可视化：
  - 结果分布环形图
  - 路线分组堆叠柱状图
  - 主要步骤成功率
  - 最耗时步骤 TOP10

## 视觉设计

- 节点：圆角矩形，内填浅色背景，深色文字。
- 阶段：用背景色块或标题栏区分。
- 状态/语义色：
  - 通过/成功：绿 `#0ca30c`
  - 失败/错误：红 `#d03b3b`
  - 跳过/警告：琥珀 `#b47a00`
  - 信息/数据：蓝 `#2a78d6`
- 配色在生成前使用 `scripts/validate_palette.js` 验证。
- 关键分支用虚线或标注说明（如 `{{DYNAMIC}}` 解析、失败附件复制）。

## 非目标

- 不引入额外依赖（纯 HTML/SVG/内联 CSS/JS）。
- 不改动现有测试代码或 reporter 逻辑。
- 不包含禅道自动提单细节（可单独成图）。

## 成功标准

- [ ] 流程图文件可双击在浏览器中正常打开。
- [ ] 关键文件路径和生成逻辑与代码一致。
- [ ] 配色通过 dataviz skill 的 palette 验证脚本。
