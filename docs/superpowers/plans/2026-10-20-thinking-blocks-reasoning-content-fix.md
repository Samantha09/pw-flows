# thinking 块回传修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** deepseek_company 请求发送前把历史 assistant 消息的 thinking 块转成 DeepSeek 原生 `reasoning_content` 字段，根治 400。

**Architecture:** 纯函数 `normalizeAssistantThinking` 做消息变换；DeepseekDiagChatModel 两个 seam 在 emit 诊断后、调 super 前变换 messages（浅拷贝，不 mutate 原请求）。

**Tech Stack:** TypeScript 严格模式、@langchain/anthropic。

**Spec:** docs/superpowers/specs/2026-10-20-thinking-blocks-reasoning-content-fix-design.md

## Global Constraints

- 注释/日志中文；变量函数名英文（CLAUDE.md §1）。
- 只改发送载荷，不改 langchain 消息对象与检查点历史。
- 诊断 emit 按原始请求计数（变换前），保持埋点语义连续。

## Review Focus

1. 多 thinking 块拼接顺序与 reasoning_content 字段形态（测试钉死）。
2. 幂等：已变换消息二次变换为空操作（防未来重复套用）。
3. 非 assistant 角色/字符串 content 不动（测试钉死）。
4. 两个 seam（非流式/流式）都变换——漏一个则流式路径（生产路径）仍 400（测试钉死）。

---

### Task 1: normalizeAssistantThinking 纯函数 + seam 接线

**Files:**
- Modify: `agent/llm/deepseek-diag.model.ts`
- Modify: `agent/llm/deepseek-diag.model.spec.ts`

**Interfaces:**
- Produces: `export function normalizeAssistantThinking(messages: unknown[]): unknown[]`

- [ ] **Step 1: 写失败测试**

spec 追加：
- 纯函数：assistant[thinking,text,tool_use] → `reasoning_content` 拼接 + content 剩 [text,tool_use]；
  多 thinking 块按序拼接；纯 text / user / tool / 字符串 content 不动；幂等。
- 端到端（两 seam 各一）：假 fetch 第一次返 200 含 thinking 块的响应，第二次捕获请求体断言
  assistant 消息带 `reasoning_content` 且无 thinking 块（流式用 `model.stream` 驱动）。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/llm/deepseek-diag.model.spec.ts --workers=1 --reporter=list`
Expected: FAIL（thinking 块原样回传）。

- [ ] **Step 3: 实现**

- `normalizeAssistantThinking`：遍历 messages，assistant 且 content 为数组时摘 thinking 块
  （浅拷贝消息对象，置 `reasoning_content`，content 过滤）；空 content 兜底空 text 块。
- `completionWithRetry` / `createStreamWithRetry`：现有 emit 逻辑之后、`super` 调用之前，
  `args[0] = { ...request, messages: normalizeAssistantThinking(request.messages) }`。

- [ ] **Step 4: 跑测试确认通过 + 回归**

Run: 同 Step 2
Expected: PASS 全部（含原 10 测试）。

- [ ] **Step 5: tsc + 全量 + 提交**

Run: `npx tsc --noEmit`；`npx playwright test agent --workers=1 --reporter=list`
Expected: 全绿。
`git commit -m "fix(llm): 历史 thinking 块发送前转 reasoning_content 字段——根治子 Agent 400"`
