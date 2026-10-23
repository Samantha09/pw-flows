# Plan: 将风险告警探索脚本改造为批量动作规划

## Context

`agent/recorder/explore-risk-warning.spec.ts` 当前使用 `agent/utils/action-space.ts` 的“一步一问”模式：每次循环构建页面视图 → 调用 LLM 生成单个动作 → 执行 → 再循环。这导致探索速度慢，且 LLM 容易在没把握时选择无意义的 `scroll`。

已新增 `agent/utils/action-plan.ts`，支持一次把页面全部可交互元素发给 LLM，返回一个包含多个动作的 `AgentPlan`，再由 `executePlan()` 顺序执行。本次任务是把 `explore-risk-warning.spec.ts` 切换到批量动作规划，同时解决：
- 去除滚动操作；
- 由 LLM 根据输入框上下文生成合理 fill 值；
- 将 debug 截图集中到 `debug/` 子目录；
- 保留递归抽屉/弹窗/下拉探索能力。

## Recommended approach

### 1. 重写 `agent/recorder/explore-risk-warning.spec.ts`

**导入调整**
- 移除 `buildActionPrompt`、`parseDecision`、`executeAction` 的导入；
- 改为从 `../utils/action-plan` 导入 `buildPlanPrompt`、`parsePlan`、`executePlan`；
- 保留 `AgentAction` 类型导入（来自 `action-space.ts`）；
- 保留 `generateInputValue` 作为 fill 占位值兜底。

**循环重构**
- 外层仍按 `maxSteps` 循环，但 `maxSteps` 现在表示“规划轮数”而非“动作数”。
- 每轮：
  1. `buildInteractivePageView(page, { rootSelector, screenshotPath: debug/... })`；
  2. `buildPlanPrompt(view, goal, actionsPerPlan, history)` → LLM；
  3. `parsePlan(raw)` 得到 `plan.actions`；
  4. 遍历 `plan.actions`，对 `type === 'fill'` 的空/占位值（空、`test`、`123`）用 `generateInputValue()` 重新生成；
  5. `executePlan(page, plan.actions, view.elements)` 批量执行；
  6. 统一 `waitForContentLoaded(page)` 与 `recorder.pull({ clear: true })`；
  7. 将本轮执行的动作摘要写入 `history`。

**叠加层递归**
- 每轮 batch 结束后调用 `findVisibleOverlayRoot(page)`；
- 若存在叠加层且 `currentDepth < maxDepth`，进入递归：
  ```ts
  await exploreContext({ ...options, currentDepth: currentDepth + 1, contextName: `${contextName}-overlay-${currentDepth + 1}`, rootSelector: overlayRoot, maxSteps: drawerMaxSteps });
  ```
- 递归结束后继续外层循环。

**截图与目录**
- 在 `outputRoot` 下创建 `debug/` 子目录；
- 所有 `debug-view-*.png` 与 `debug-login.png` 写入该目录。

### 2. 新增环境变量 `AGENT_ACTIONS_PER_PLAN`

在 `agent.env` 与 `agent.env.example` 的探索参数区块追加：
```ini
# 每次 LLM 规划生成的最大动作数（批量执行）
AGENT_ACTIONS_PER_PLAN=4
```

在 `explore-risk-warning.spec.ts` 中解析：
```ts
const isDebug = process.env.DEBUG === 'true';
const actionsPerPlan = parseInt(
    process.env.AGENT_ACTIONS_PER_PLAN ?? (isDebug ? '6' : '4'),
    10
);
```

### 3. `agent/utils/action-plan.ts` 保持不变

当前 `buildPlanPrompt` 已明确要求：
- 禁止 `scroll` 操作；
- `fill` 必须根据 placeholder/aria-label/页面上下文生成合理值；
- 优先覆盖不同类型元素，避免重复点击同类元素。

`executePlan()` 已有 selector/text/bbox 多重 fallback，本次无需修改。

### 4. `agent/utils/test-data-generator.ts` 作为兜底复用

对 LLM 返回的占位 fill 值，用 `generateInputValue(llm, { label, type, pageContext: goal })` 重新生成。记录中文日志：「为输入框 [${index}] 生成测试值「${generated}」」。

## Critical files

- `agent/recorder/explore-risk-warning.spec.ts` — 主改造文件
- `agent.env` — 新增本地配置
- `agent.env.example` — 新增模板配置
- `agent/utils/action-plan.ts` — 已存在，保持使用
- `agent/utils/test-data-generator.ts` — 兜底生成 fill 值

## Verification

1. 类型检查：
   ```bash
   npx tsc --noEmit
   ```
2. 运行 Agent 探索测试：
   ```bash
   npx playwright test agent --workers=1 --reporter=list
   ```
3. 结果检查：
   - `demo-apps/aisecgw-demo/generated/raw/debug/` 下存在 debug 截图；
   - 生成的 `risk-warning.rec.ts` 中无硬编码 `test`/`123`；
   - 日志出现 `overlay-1`、`overlay-2` 等递归探索记录；
   - 除首次 `page.goto(env.baseUrl)` 外，无直接跳转到内部 hash URL。

## Risks / open questions

- Batch 执行期间 DOM 变化可能导致后续动作 index 失效。缓解：保持 `actionsPerPlan` 较小（4–6），`executePlan` 已有 selector/text/bbox 多层 fallback，失败后立即进入下一轮重新采集视图。
- 叠加层在 batch 中间弹出可能干扰外层动作。缓解：限制 batch 大小，batch 结束后统一检测叠加层并递归进入。
- LLM 可能仍返回占位 fill 值。缓解：执行前遍历校验并用 `generateInputValue` 重新生成。
