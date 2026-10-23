# TUI 复制模式实施 plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** TUI 一键挂起、纯文本输出历史消息供终端原生复制，按任意键无损恢复。

**Architecture:** run-tui.ts 主导：Ctrl+O → 停轮询、冲刷缓冲、ink unmount、stdout 打
印纯文本 → stdin 等一次按键 → 重渲染恢复。InputBox/App 增 onCopyMode 透传；
ReplController 零改动。

**Tech Stack:** ink 4.4.1、Node readline（非 TTY 退化）、既有 run-tui.spec fake
stdin/stdout 测试架。

**Spec:** docs/superpowers/specs/2026-10-20-tui-copy-mode-design.md

## Global Constraints

- 提示词/注释/日志/test.step 中文（CLAUDE.md §1）；文件名 kebab-case。
- 用户已声明范围：**仅复制模式**。闪烁/打断延迟/宽字符/行编辑一律不碰。
- 不动 `ReplController` 行为（仅 HELP 文案可改）。
- 验收：`npx tsc --noEmit` 0 错（demo-apps/default-demo 存量错误除外）；
  `npx playwright test agent/chat/tui/run-tui.spec.ts --workers=1 --reporter=list` 全绿。

## Review Focus

1. copy mode 期间回合事件（token / onTurnEnd / confirm）不丢、不炸（测试钉死恢复
   后内容完整）。
2. Ctrl+C 在 copy mode 里是「返回」不是「退出会话」（测试钉死）。
3. confirming 态 Ctrl+O 必须被忽略（确认框独占输入）。
4. 非 TTY 退化路径不 setRawMode、不死等（测试环境就是非 TTY fake stdin）。

---

### Task 1: Copy mode——挂起、纯文本输出、按键恢复

**Files:**
- Modify: `agent/chat/tui/run-tui.ts`（挂起/恢复主逻辑 + RunTuiOptions 不变）
- Modify: `agent/chat/tui/input-box.ts`（Ctrl+O 捕获 + onCopyMode）
- Modify: `agent/chat/tui/app.ts`（TuiAppProps 增 onCopyMode 透传）
- Modify: `agent/chat/repl.ts`（HELP_TEXT 补一行说明）
- Test: `agent/chat/tui/run-tui.spec.ts`

**Interfaces:**
- Consumes: 既有 `view.messages`（DisplayMessage.text 纯文本）、`paint()`、
  `flushPending()`、`controller.mode`。
- Produces: `runTui` 内部 `enterCopyMode(): Promise<void>`；
  `TuiAppProps.onCopyMode: () => void`；`InputBoxProps.onCopyMode?: () => void`。

- [ ] **Step 1: 写失败测试**（run-tui.spec 追加 4 条，见 spec §4 之 1/2/3/5）

  - `复制模式：Ctrl+O 卸载 UI 并输出纯文本历史，按键恢复`
  - `复制模式：Ctrl+C 返回而非退出会话`
  - `复制模式：running 态可进入，恢复后流式 token 继续上屏`
  - `复制模式：幂等，挂起中重复触发被忽略`

  fake stdin 无 setRawMode——实现需对非 TTY 退化（`typeof stdin.setRawMode ===
  'function'` 判定，测试路径走 readline/一行退化或 once('data') 皆可，断言层只认
  「写键 → 恢复」）。

- [ ] **Step 2: 跑测试确认失败**

  Run: `npx playwright test agent/chat/tui/run-tui.spec.ts --workers=1 --reporter=list`
  Expected: 4 条新用例 FAIL（无 copy mode 行为，帧中无提示行）

- [ ] **Step 3: 实现**

  run-tui.ts：
  - 模块级纯函数 `formatTranscript(messages: DisplayMessage[]): string`（提示行 +
    逐条 `❯ ` / `⚙ ` / 原文，末尾返回提示），单测可独立断言；
  - `enterCopyMode`：置 `suspended`、清 timer、flushPending、`unmount()`、
    stdout.write(transcript + 返回提示)、等键（raw `once('data')`，收到
    `'\u0003'` 与任意键同义）、`setRawMode(false)`、`render(paintApp())` 重建
    timer 并全量 paint；全程 try/finally 保证恢复；
  - `paint()` 与轮询 tick 首行 `if (suspended) return`（数据仍由 apply 更新）；
  - `ctrlC()` 分流：copy mode 等待中走「返回」分支由 enterCopyMode 内部消化
    （InputBox 在挂起后已卸载，收不到键，无需特殊处理）。

  input-box.ts：useInput 首段增 `if (key.ctrl && input === 'o' && active) {
  onCopyMode?.(); return; }`（confirming 态 active=false 天然忽略）。

  app.ts：TuiAppProps 增 `onCopyMode?: () => void`，InputBox 透传。

  repl.ts：HELP_TEXT 增 `提示：TUI 中按 Ctrl+O 进入复制模式，历史消息以纯文本输出供
  终端选择复制。`

- [ ] **Step 4: 全量验证 + 提交**

  Run: `npx tsc --noEmit`（grep -v demo-apps/default-demo）；
  `npx playwright test agent/chat/tui/run-tui.spec.ts --workers=1 --reporter=list`
  Expected: 全绿
  `git commit -m "feat(tui): 复制模式——Ctrl+O 挂起 UI 输出纯文本历史供终端复制"`

---

## 回滚

单 commit revert。无状态/数据迁移；HELP 文案随 revert 一并还原。
