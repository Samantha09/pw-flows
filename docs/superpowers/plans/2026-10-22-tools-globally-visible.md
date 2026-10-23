# 聊天 Agent 工具全局可见化（worker 共享全量工具集）

日期：2026-10-22
状态：待审核

## 背景与目标

用户提出「工具应该全局可见」：当前 `partitionTools` 把每个工具**排他**分给唯一子 Agent（read_file→plan、execute_script→run、reset_conversation→diagnose……），主管答不出系统工具清单、派错 Agent 即能力缺失。本方案让 plan / run / diagnose 三个 ReAct 子 Agent **共享全量工具集**，任何 worker 都能调用任何工具，路由只影响效率、不影响能力。

**目标**：

- 三个对话式子 Agent（planAgent / runAgent / diagnoseAgent）挂载全量非 explore 工具；
- supervisor 提示词与三个子提示词同步更新，如实描述「工具全局可见、派发按职责」；
- 确认门语义不变：破坏性工具无论被谁调用都经 `wrapWithConfirmGate` 逐次确认。

**非目标**：

- **不改 supervisor 节点本身**：`createSupervisor` 框架的主管只持 handoff 工具，要主管亲自执行工具需自写主管 ReAct 节点，属另一量级的工作，不在本方案。全局化后此短板大幅缓解（派错 worker 也能干活）。
- **不改 exploreAgent**：它是确定性 StateGraph（explore_sitemap→scout_mine→finalize 固定节点），无 ToolNode，工具以节点覆盖形式注入；给它挂任意工具等于重构其图拓扑，单独立项。
- 不删任何工具、不改工具实现与 schema。

**反目标**：为追求全局化把诊断修复工具（reset_conversation / rerun_last_turn）变成无确认裸奔——确认门必须继续罩住全部破坏性工具。

## 方案概述

### 关键设计点

1. **装配改为共享挂载**：[supervisor.ts](agent/chat/agents/supervisor.ts) `buildAgentGraph` 中，plan/run/diagnose 三个 `createReactAgent` 改传同一份全量工具数组（能力工具 + ops + scaffold + 诊断 + 系统工具，除去 explore 节点覆盖）。同一 StructuredTool 实例可安全共享（ops 的 restart_browser 此前已在 run/diagnose 间共享，有先例）。
2. **`partitionTools` 语义收窄**：只保留 explore 节点覆盖的按名匹配（exploreOverrides）；其余工具不再排他分组、不再 fail-fast 抛「无法分类」——统一进全量数组。**代价**：原先「漏登记即抛错」的安全网消失，漏登记的工具会被静默全局挂载（仍套确认门，不会绕过审批，只是提示词可能没提）。接受此代价（裁定，见 ledger）。
3. **提示词更新**（[system.prompt.ts](agent/chat/system.prompt.ts)）：
   - supervisor：「三个子 Agent 拥有同一套全量工具；派发按职责与效率选择，派错也能完成」；
   - PLAN / RUN / DIAGNOSE：【可用工具】改为「核心职责工具 + 共享系统工具」两段，共享段统一列 read_file / analyze_screenshot / execute_script / write_file / 业务 ops / restart_browser 及确认门约定。
4. **确认门不变**：`wrapWithConfirmGate` 在 runner 层已对全部工具套过，子 Agent 间共享同一批已套门实例，破坏性调用仍逐次 interrupt 确认。

### 文件结构

```
agent/chat/agents/supervisor.ts      # 修改：共享挂载 + partitionTools 收窄
agent/chat/system.prompt.ts          # 修改：四个提示词重写工具可见性描述
agent/chat/agents/supervisor.spec.ts # 修改：分组断言改为共享挂载断言
docs/superpowers/plans/2026-10-22-tools-globally-visible.md
docs/superpowers/specs/2026-10-22-tools-globally-visible.md
```

## 任务分解

1. **specs**：接口与行为规格（随本 plan 提交审核）。
2. **TDD**：supervisor.spec 先写红灯——断言 plan/run/diagnose 三个 worker 的工具集两两相等且等于全量集（含 execute_script 同时出现在 plan 与 run）。
3. **实现**：改 `buildAgentGraph` 装配与 `partitionTools`；跑绿。
4. **提示词重写**：四个提示词按方案概述 3 更新（纯文本，无测试，走 review）。
5. **验证**：`npx tsc --noEmit`；`npx playwright test agent/chat/agents/supervisor.spec.ts agent/chat/runner.spec.ts agent/chat/system-tools.spec.ts --workers=1 --reporter=list`；受影响的 graph.spec / explore 相关 spec 如有分组断言一并修。

## 验收标准

- 三个 worker 各自 `tools` 数组内容一致且含全部非 explore 工具；
- supervisor.spec 共享挂载用例绿，旧排他分组用例已按新语义改写（不是删除覆盖）；
- `isDestructiveTool` / `wrapWithConfirmGate` 路径无变动，破坏性工具确认行为不变（既有 runner.spec 用例保持绿即为证明）；
- 提示词如实描述全局可见性与确认门；
- tsc 干净，相关 spec 全绿。

## 回滚方案

改动集中在 `buildAgentGraph` 装配段与一个分类函数 + 提示词文本。回滚 = 还原装配段为排他分组（git 历史可取）+ 提示词回退。无状态格式、无数据迁移。
