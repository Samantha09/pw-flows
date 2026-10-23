# TUI 复制模式设计（copy mode）

日期：2026-10-20
状态：待用户审核

## 1. 背景与问题

对话式 Agent 的 TUI（`agent/chat/tui/`，ink 4.4.1）渲染在「即时重绘」模式下：界面
不是静态文本，ink 用 ANSI 原地改写屏幕底部区域（`node_modules/ink/build/ink.js` 的
`log-update` 路径）。由此带来复制障碍：

- **流式输出期间**：每来一个 token / 状态栏每变一次，屏幕区域被重写，拖选区域被
  破坏，选择「被取消」；
- **空闲时**（ink 有 `output !== lastOutput` 去重，物理上不重写）虽然可选中，但
  多数用户不知道要去 scrollback 里翻历史。

用户使用 VSCode 内置终端，核心诉求：**把历史消息内容拷出终端**（贴进文档/ Issue /
禅道单）。

成熟开源项目参照：

- **bubbletea / gum（Charmbracelet）**：pager/copy 模式——按键临时挂起 UI，内容以
  纯文本落入普通终端缓冲，随便选择，按任意键恢复；
- **Codex CLI / Claude Code**：主屏滚动保留 + 复制友好的翻页/导出；
- **aider**：纯流式输出天然全可复制。

本设计采用 **挂起式 copy mode**（最接近 gum pager 的模式），改动最小、对 ink 渲染
管线零侵入。

## 2. 目标与非目标

### 2.1 目标

- TUI 内一键进入复制模式：当前全部历史消息以**纯文本**（无 ANSI/样式）输出到普通
  终端缓冲，用户可用终端原生选择/复制（VSCode 内置终端直接拖选即可）；
- 按任意键（或 Ctrl+C）返回 TUI，界面完整恢复，不丢流式 token、不卡状态；
- 回合进行中（running 态）也可进入，拷贝边跑边产出的内容。

### 2.2 非目标（本次不做，另行立项）

- 流式屏幕闪烁根治（现 8fps 限帧缓解；根治需 Static 化/窗口化渲染）；
- 打断/确认响应慢的时序重构（120ms 轮询改事件驱动）；
- 宽字符光标、行编辑（Ctrl+A/E/U/K）、↑↓ 历史召回；
- plain REPL 复制支持（plain 模式天然可复制，无需处理）。

## 3. 方案

### 3.1 交互契约

| 项 | 约定 |
|---|---|
| 触发键 | **Ctrl+O**（空闲与 running 态均可；confirming 态忽略——确认对话框独占输入） |
| 进入时行为 | 暂停 120ms 轮询 timer → 冲刷 pendingTokens → ink `unmount()` → stdout 打印纯文本历史 + 提示行 |
| 提示行（头） | `—— 复制模式：以下是历史消息纯文本，自由选择复制 ——` |
| 消息格式 | 逐条一行：`❯ <user 文本>` / 正文原文 / `⚙ <tool 行>` / system 原文（取 `DisplayMessage.text`，天然无 ANSI） |
| 提示行（尾） | `—— 按任意键返回 TUI ——` |
| 返回键 | 任意键；**Ctrl+C 语义=返回 TUI**（不退出会话） |
| 返回时行为 | 恢复 stdin 模式 → 重新 `render(paintApp())` → 重启 timer → 全量 paint 一次 |

### 3.2 关键实现点（run-tui.ts 为主，InputBox 增回调）

1. **挂起标志**：copy mode 期间置 `suspended = true`；`paint()` / 轮询 tick 在
   suspended 时只更新 `view` 数据、**不调用 rerender**（unmounted instance 上
   rerender 行为未定义）；期间累积的流式 token 照常入 `pendingTokens` 缓冲，
   恢复时统一 flush。
2. **unmount 与恢复**：`unmount()` 走 `log.done()` 清除 UI 区域、恢复 cooked mode
   （ink `useInput` hook cleanup 自动 `setRawMode(false)`）；恢复时重新
   `render(paintApp())` + 重建 120ms timer。
3. **按键捕获**：`process.stdin.isTTY` 时 `setRawMode(true)` + `once('data')`
   等一次按键（收到即 `setRawMode(false)`）；非 TTY（测试/管道）退化为
   `readline.question` 等一行。Ctrl+C 在 raw 下收到 `'\u0003'`，映射为返回。
4. **InputBox**：useInput 捕获 `key.ctrl && input === 'o'` → `onCopyMode()`；
   `active=false`（confirming）时不响应。App/TuiAppProps 增 `onCopyMode` 透传。
5. **不动 ReplController**：copy mode 是纯 UI 层能力，控制器无感知；队列/回合
   继续照常运行。
6. **横幅提示**：TUI 启动横幅与 `/help` 文案补一行复制模式说明。

### 3.3 错误处理

| 场景 | 处理 |
|---|---|
| copy mode 期间回合结束（onTurnEnd） | 只更新 view / 收尾气泡数据，不重渲染；恢复时一次性呈现 |
| copy mode 期间 confirm 弹出（回合内工具要确认） | pendingConfirm 挂起等用户返回；恢复后确认框照常渲染（ConfirmDialog 由 mode 驱动） |
| 非 TTY stdin | 退化为「按回车返回」，不 setRawMode |
| 重复按 Ctrl+O | suspended 标志幂等，忽略 |
| unmount 后 render 前进程退出 | copyMode 等待用独立 promise，退出路径 cleanup 照常（timer 已停，无泄漏） |

### 3.4 回滚

改动集中在 `run-tui.ts` / `input-box.ts` / `app.ts` / `repl.ts`（HELP 文案）
+ 对应 spec；单 commit revert 即可，无数据/状态迁移。

## 4. 测试策略

run-tui.spec e2e（fake stdin/stdout，断言去 ANSI 后的输出）：

1. **进入 copy mode**：写入若干消息 → Ctrl+O → stdout 帧出现提示行与纯文本历史
   （user/assistant/tool/system 原文），且 UI 已卸载（无 prompt 区）；
2. **按键恢复**：copy mode 下写入任意键 → TUI 重现（「就绪」+ 提示符），消息不丢；
3. **Ctrl+C 返回语义**：copy mode 下 Ctrl+C → 返回 TUI 且**会话未退出**（无 exit
   调用）；
4. **running 态可进入**：回合未结束时 Ctrl+O 同样进入；恢复后流式 token 继续上屏；
5. **幂等**：copy mode 中再触发进入被忽略。

## 5. 验收标准

- 上述 5 条 e2e 全绿，`npx tsc --noEmit` 0 错；
- 真实 VSCode 内置终端手工验证：Ctrl+O → 拖选复制成功 → 按键返回，流式输出不丢、
  状态栏正常；
- ReplController 零改动（git diff 不触及 runner/repl 逻辑，仅 HELP 文案）。
