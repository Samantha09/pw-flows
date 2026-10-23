# DeepSeek 公司端点 Provider 实施 Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 对话式 Agent 支持经 `ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY` 三件套走公司 DeepSeek 端点。

**Architecture:** `chat-model.ts` 增加 `deepseek_company` provider 分支（结构照抄 kimi 分支，无默认端点/模型），`agent.env` 切 `AGENT_LLM_PROVIDER`。

**Tech Stack:** TypeScript、@langchain/anthropic、Playwright test runner

**Spec:** docs/superpowers/specs/2026-10-19-deepseek-company-provider-design.md

## Global Constraints

- 注释/日志/报错/commit 全中文；标识符英文。
- 凭据值绝不打印、不提交（agent.env 已 gitignore）。
- 不自动 git commit 生成的文件之外的内容变更；代码改动按仓库惯例由人工 review。
- 新增代码后 `npx tsc --noEmit`。
- 测试精确指定 spec 文件：`npx playwright test agent/llm/chat-model.spec.ts --reporter=list`。

## Review Focus

- base URL / model 缺省时必须抛错而不是静默回落（回落到 kimi 默认端点会向错误的服务器发公司 token）。
- `AGENT_LLM_PROVIDER=deepseek_company` 不显式传 provider 参数时也要命中新分支。

---

### Task 1: buildChatModel 支持 deepseek_company

**Files:**
- Modify: `agent/llm/chat-model.ts`（`ChatProvider` 类型 + `buildChatModel` 新分支）
- Test: `agent/llm/chat-model.spec.ts`

**Interfaces:**
- Produces: `ChatProvider = 'claude' | 'kimi' | 'deepseek_company'`；`buildChatModel(env, 'deepseek_company')` 读 `ANTHROPIC_{AUTH_TOKEN,BASE_URL,MODEL}_DEEPSEEK_COMPANY`。

- [ ] **Step 1: 写失败测试**（spec 测试策略 1-3：三变量构造、缺参报错、env 选择分支）
- [ ] **Step 2: 跑测试确认 RED** — `npx playwright test agent/llm/chat-model.spec.ts --reporter=list`，预期 deepseek 相关断言失败
- [ ] **Step 3: 实现** — `ChatProvider` 联合类型加 `'deepseek_company'`；kimi 分支后加 if 分支（缺 token/baseUrl/model 分别抛中文错）
- [ ] **Step 4: 跑测试确认 GREEN** + `npx tsc --noEmit`
- [ ] **Step 5: 提交**（中文 commit message）

### Task 2: 切换 agent.env 并放开 cli 选项说明

**Files:**
- Modify: `agent.env`（`AGENT_LLM_PROVIDER=claude` → `deepseek_company`，仅此一行）
- Modify: `agent/cli.ts:188`（`--llm-provider <claude|kimi>` → `<claude|kimi|deepseek_company>`）

**Interfaces:**
- Consumes: Task 1 的 provider 分支。
- Produces: 运行 `npx tsx agent/cli.ts chat` 时模型走公司 DeepSeek 端点。

- [ ] **Step 1: 改 agent.env 一行**（不打印凭据值）
- [ ] **Step 2: 改 cli.ts 选项说明**（值本就透传，仅 commander 校验放开）
- [ ] **Step 3: `npx tsc --noEmit`** 通过
- [ ] **Step 4: 提交 cli.ts**（agent.env 为 gitignore 文件不入库）

## 回滚方案

- 代码：`git revert` Task 1 提交。
- 配置：agent.env 的 `AGENT_LLM_PROVIDER` 改回 `claude` 即恢复原行为，无残留。

## 验收标准

- `npx playwright test agent/llm/chat-model.spec.ts --reporter=list` 全绿，`npx tsc --noEmit` 干净。
- `AGENT_LLM_PROVIDER=deepseek_company` 时 `createChatModel()` 构造的模型指向公司端点。
