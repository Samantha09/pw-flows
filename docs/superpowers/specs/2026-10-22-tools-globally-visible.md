# 工具全局可见化——行为规格

日期：2026-10-22
状态：待审核
配套 plan：[2026-10-22-tools-globally-visible.md](../plans/2026-10-22-tools-globally-visible.md)

## 1. 装配接口（supervisor.ts）

```ts
export interface ToolGroups {
    /** exploreAgent 节点覆盖：按名匹配的 explore 能力工具（此映射保留不变） */
    exploreOverrides: Map<ExploreNodeName, StructuredToolInterface>;
}

/**
 * 按名提取 explore 节点覆盖；其余工具不再分组，由 buildAgentGraph 全量共享给
 * plan / run / diagnose 三个 worker。
 */
export function partitionTools(tools: StructuredToolInterface[]): ToolGroups;
```

- `partitionTools` 对 explore 能力名（explore_sitemap / scout / mine_page）之外的名字**不再抛「无法分类」**，直接忽略（由调用方全量挂载）。
- `buildAgentGraph` 内：`const workerTools = tools.filter((t) => !EXPLORE_CAPABILITY_NAMES.has(t.name))`；三个 `buildXxxAgent({ tools: workerTools })` 传同一数组引用。

## 2. 行为语义

| 项 | 语义 |
|---|---|
| 工具可见性 | plan / run / diagnose 三个 ReAct worker 各持全量非 explore 工具；同一实例共享 |
| explore 能力 | 仍经 exploreOverrides 以节点覆盖注入 exploreAgent 图，不进 worker 工具集（explore_sitemap 等只出现在 exploreOverrides） |
| 确认门 | 不变：runner 层 `wrapWithConfirmGate` 已套全量工具；任一 worker 调破坏性工具都触发同一 interrupt 确认流 |
| 破坏性判定 | `isDestructiveTool` / `READONLY_OPS` 不动 |
| 日志/事件 | 不变；共享实例并发不存在（子 Agent 间串行移交） |

## 3. 提示词语义（system.prompt.ts）

- **SUPERVISOR**：明确「plan/run/diagnose 持有同一套全量工具，派发按职责与效率，派错也能完成」；保留四 Agent 职责一句话描述。
- **PLAN / RUN / DIAGNOSE**：【可用工具】分两段——「核心工具」（各 Agent 的主责能力）+「共享系统工具」（read_file、analyze_screenshot、execute_script、write_file、业务 ops、restart_browser）及统一确认门约定（破坏性调用系统会请求用户确认，被拒不重试）。

## 4. 错误处理

- 无新增错误路径。`partitionTools` 不再抛 `无法分类`（行为变更，属本方案目标而非缺陷）。
- exploreOverrides 按名匹配逻辑不变：名字在 `EXPLORE_CAPABILITY_NAMES` 内的工具仍进覆盖映射，不进 worker 全量集。

## 5. 测试策略

| 用例 | 断言 |
|---|---|
| 三 worker 工具集全局一致 | 构造含能力/ops/scaffold/诊断/系统工具的输入数组，经 buildAgentGraph（或暴露的装配辅助）后 plan/run/diagnose 的 tools 两两相等且等于全量非 explore 集 |
| explore 覆盖不进 worker 集 | explore_sitemap/scout/mine_page 出现在 exploreOverrides，但不出现在任何 worker 的 tools 里 |
| 未分类名不再抛错 | 一个不在任何清单里的工具名（如 `future_tool`）不抛「无法分类」，进入全量 worker 集 |
| 确认门路径回归 | 既有 runner.spec 破坏性确认/拒绝用例保持绿（execute_script 等破坏性工具在全局化后仍走 interrupt） |
| supervisor.spec 旧排他断言改写 | 原「某工具只属于某组」的断言按新语义改写为「存在于全部 worker」 |
