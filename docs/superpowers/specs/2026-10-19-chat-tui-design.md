# Chat TUI 界面设计（Claude Code 式交互）

日期：2026-10-19
状态：待审核

## 背景

对话式 Agent 目前是裸 readline REPL（[repl.ts](../../../agent/chat/repl.ts)）：无颜色、无 Markdown、
回答整轮跑完才一次性输出、工具调用只在日志文件里。用户要求交互达到 Claude Code 水准：
**整屏 TUI + 流式输出**（已确认的两个取舍）。

## 目标

1. 整屏终端界面（ink + React）：消息滚动区、底部输入框、状态栏。
2. 助手回答流式渲染（打字机效果），支持打断。
3. 工具调用以活动行展示（名称 + 参数摘要 + 耗时/状态）。
4. Markdown 轻量渲染（标题/粗体/行内代码/代码块/列表）。
5. 确认门渲染为 y/n 对话框；待发送队列、运行中状态可视化。
6. 保留无头核心（ReplController 状态机不动，现有单测不回退）；旧 readline REPL 保留为 `--plain` 回退。

## 架构

```
┌────────────────────────────────────────────┐
│ ink App（agent/chat/tui/，新）              │
│  MessageList │ InputBox │ StatusBar │ Confirm│
└──────────────┬─────────────────────────────┘
               │ ReplIo 适配（out/onPrompt/confirm 回调）
┌──────────────▼─────────────────────────────┐
│ ReplController（repl.ts，无头核心，保留）    │
└──────────────┬─────────────────────────────┘
               │ session.turn(input, { signal, confirm, onToken })
┌──────────────▼─────────────────────────────┐
│ ChatRunner（runner.ts）：invoke → stream     │
│ streamMode 'messages'，AIMessageChunk 回调   │
└──────────────┬─────────────────────────────┘
               │ supervisor 图（LangGraph）
```

**关键决策**

- **无头核心不动**：ReplController 本就 IO 解耦（out/onPrompt/confirmHandler 注入），
  ink 层只做一个新绑定，repl.spec.ts 367 行测试全部保留。
- **流式在 runner 层做**：`turn()` 增加可选回调参数 `TurnHandlers { onToken?, onToolCall? }`，
  内部把 `graph.invoke` 换成 `graph.stream(payload, config, { streamMode: 'messages' })` 逐条消费；
  中断侦测逻辑（getState + extractInterrupt + Command resume）原样复用。
- **流过滤**：supervisor 图内子 Agent（exploreAgent 等）的 token 也会出现在 messages 流里，
  只透传 `metadata.langgraph_node` 为 supervisor 主节点（'agent'）的 AIMessageChunk 文本块；
  工具调用块（tool_calls 非空）不进入正文流，改走 `onToolCall` 渲染活动行。
- **输入框自研**（约 80 行 useInput 组件）：ink-text-input 与 ink 5 的版本适配有风险，
  自研单行输入（可打印字符/退格/左右光标/Home/End），多行粘贴与 `\` 续行仍走
  ReplController 的 feedLine 逻辑（行为不变）。
- **Markdown 轻量自研渲染**：不引 ink-markdown（其 marked 依赖与 ink 5 适配未验证），
  自研组件支持：ATX 标题、粗体/行内代码、围栏代码块、无序列表、分隔线；其余按纯文本。
- **入口选择**：`agent/chat/main.ts` 默认启动 TUI；`AGENT_CHAT_UI=plain` 或 `--plain` 走旧 REPL。
- **MockChatModel 补流式**：实现 `*_streamResponseChunks`，使 runner 流式路径可被单测覆盖
  （队列脚本逐条按 chunk 吐出）。

## 接口

### ChatRunner（runner.ts，新增）

```ts
export interface TurnHandlers {
    /**  supervisor 正文的流式文本块 */
    onToken?: (text: string) => void;
    /** 工具调用活动通知（name + 参数摘要） */
    onToolCall?: (info: { name: string; argsSummary: string }) => void;
}
turn(input: string, opts?: TurnOptions & TurnHandlers): Promise<void>;
```

缺省回调时行为与现状完全一致（内部仍走 stream，但不外抛 chunk）——
invoke 改 stream 是行为等价替换，recursionLimit/signal/confirm 语义不变。

### TUI 模块（新增 agent/chat/tui/）

- `app.tsx`：根组件，组合各面板，持有消息列表 state。
- `input-box.tsx`：自研单行输入，向上暴露 submit/queue/command 事件。
- `message-list.tsx`：滚动区；消息分 assistant/user/tool-activity/system 四类渲染。
- `markdown.tsx`：轻量 Markdown 渲染组件。
- `confirm-dialog.tsx`：y/n 确认对话框。
- `status-bar.tsx`：连接状态 / 运行状态 / 队列长度 / hop 计数。
- `run-tui.ts`：入口，构造 ink render，把 ReplIo 回调接到 ReplController。

## 错误处理

| 场景 | 行为 |
| --- | --- |
| 终端不支持整屏（非 TTY，如 CI/管道） | 自动回落 plain REPL（检测 `process.stdout.isTTY`） |
| 流式中途打断（/stop、Ctrl-C） | 现有 sealDanglingToolCalls + 补偿消息逻辑不变，UI 显示「已打断」 |
| 子 Agent 内部 token | 不透传到正文流，避免污染用户可见回答 |
| ink 渲染异常 | 顶层 ErrorBoundary 降级为 plain 输出该行文本，不崩溃会话 |
| 模型/图抛错 | 红色错误条显示在消息区，会话继续可用（现状一致） |

## 测试策略

1. **runner 流式**（runner.spec.ts 追加）：注入 MockChatModel（补 *_streamResponseChunks），
   断言 onToken 收到完整正文、子图 token 被过滤、onToolCall 收到工具名、
   无回调时 turn() 行为不变、interrupt/resume 在流式下仍工作。
2. **MockChatModel**（mock-chat-model.ts/spec.ts）：流式 chunk 按脚本队列吐出。
3. **TUI 组件**（ink-testing-library，devDep）：渲染 app，模拟 stdin 输入，
   断言帧内出现彩色标记/组件文本；input-box 光标移动、退格、提交。
4. **markdown 渲染**：纯函数 parse → 断言组件树/文本结构（不走 ink，解析层与渲染层分离）。
5. **入口选择**（main.spec.ts）：AGENT_CHAT_UI/plain 与非 TTY 回落断言。
6. 全量回归：chat 目录全部 spec。

## 非目标

- 不做主题切换/暗色配置（跟随终端原生配色，ink 默认）。
- 不做鼠标滚动/富文本剪贴板。
- 不改 supervisor 图结构与工具逻辑。
- 不替换 ReplController 状态机（只加绑定层）。
