# 聊天 Agent 系统工具集——接口规格

日期：2026-10-21
状态：待审核
配套 plan：[2026-10-21-chat-system-tools.md](../plans/2026-10-21-chat-system-tools.md)

## 1. 模块接口

```ts
// agent/chat/system-tools.ts

export interface SystemToolsContext {
    /** 当前页面持有者；analyze_screenshot 执行时读 .current */
    page: PageHolder;
    /** 会话模型；视觉模型缺失时作为识图回退 */
    model: BaseChatModel;
    /** 项目根目录（沙箱边界）；缺省 process.cwd() */
    projectRoot?: string;
    logger?: AgentLogger;
    /** 懒连接回调；缺省表示无懒连接（页面不可用抛「浏览器未连接」） */
    ensureBrowser?: () => Promise<Page>;
    /** 视觉模型覆盖；缺省 createChatModel('anthropic')，构造失败退回 model */
    visionModel?: BaseChatModel;
}

export function buildSystemTools(ctx: SystemToolsContext): StructuredToolInterface[];
```

`resolveInRoot(root: string, p: string): string`（不导出，模块内）：双重校验——① `path.resolve` 后 lexical 前缀校验（必须先于 realpath，越界路径往往不存在，否则被 ENOENT 抢先）；② `fs.realpathSync` 后再次前缀校验（防根内符号链接指向根外逃逸，终审 finding 1 修复）。写场景目标可能尚不存在：自底向上找最近存在的祖先 realpath 后拼接剩余段再校验。越界抛中文错误。

## 2. 工具定义

### 2.1 execute_script

- **描述**：在本地项目目录内执行 shell 命令并返回输出（有超时，输出截断）。
- **schema**：
  - `command: string` — 要执行的 shell 命令；
  - `timeoutMs?: number` — 超时毫秒数，默认 30000，上限 120000，超出按 120000 处理；
  - `cwd?: string` — 工作目录（相对项目根或绝对路径），经 `resolveInRoot` 校验。
- **输出**：中文摘要字符串：`退出码 X\nstdout:\n...\nstderr:\n...`；stdout/stderr 各截断至 4000 字符（截断处标注 `...[已截断]`）。
- **破坏性**：是。不加入 `READONLY_OPS`，`isDestructiveTool` fail-closed 默认走确认门。
- **实现**（终审修订）：`node:child_process` 的 `spawn('/bin/sh', ['-c', command])` + 增量缓冲（单流上限 512KB）。用 **`exit` 而非 `close` 事件**收尾——`close` 要等 stdio 管道关闭，持有继承管道的逃逸孙进程（nohup/setsid/daemon 化）会让 `close` 永远不触发从而悬挂整个 agent turn；`exit` 在直接子进程结束时即触发。超时经 `killTree`（pgrep 递归先子后父）杀整棵进程树 + `child.kill` 兜底 + 2s 硬兜底 settle。spawn 失败（cwd 不存在等）只触发 `error` 事件 → 中文「命令启动失败」。被信号终止（OOM-kill、外部 pkill）如实报告 `被信号 X 终止`，不误报退出码 0。
- **错误处理**：路径越界 → 返回中文错误字符串（不抛）；超时 → 返回「命令执行超时（Xs）」+ 已收集的部分输出；进程 spawn 失败 → 返回中文错误信息。

### 2.2 analyze_screenshot

- **描述**：截取当前浏览器页面并基于截图回答一个视觉问题。
- **schema**：
  - `question: string` — 针对截图的自然语言问题（如「这个页面渲染是否正常」）；
  - `fullPage?: boolean` — 是否截取整页，默认 false（视口）。
- **输出**：视觉模型的中文回答文本。
- **破坏性**：否。加入 `READONLY_OPS`。
- **实现**：
  1. 懒连接守卫（与 capability-tools 同款：页面不可用先 `ensureBrowser`，缺省抛「浏览器未连接」）；
  2. `page.screenshot({ encoding: 'base64', fullPage })`；
  3. 构造 `new HumanMessage({ content: [{ type: 'text', text: question }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + base64 } }] })`，经 `(ctx.visionModel ?? 回退) .invoke([msg])` 得到回答。
- **视觉模型解析顺序**：`ctx.visionModel` > `createChatModel('claude')`（try/catch，缺 key 等构造失败退回）> `ctx.model`。
- **错误处理**：模型 invoke 抛错（如当前 provider 不支持图像）→ catch 后返回中文提示：「当前模型不支持图像输入，请设置 ANTHROPIC_API_KEY 或以 anthropic provider 启动」；截图本身失败 → 返回中文错误。

### 2.3 read_file

- **描述**：读取项目目录内的文本文件内容。
- **schema**：
  - `path: string` — 文件路径（相对项目根或绝对路径），经 `resolveInRoot` 校验；
  - `maxBytes?: number` — 读取上限，默认 65536。
- **输出**：文件内容原文；超过 `maxBytes` 时截断并标注 `...[已截断]`。
- **破坏性**：否。加入 `READONLY_OPS`。
- **错误处理**：越界/不存在/读取失败 → 中文错误字符串；内容为疑似二进制（前 8000 字节含 `\0`）→ 返回「二进制文件不支持读取」。

### 2.4 write_file

- **描述**：向项目目录内写入文本文件（覆盖已有内容）。
- **schema**：
  - `path: string` — 目标文件路径，经 `resolveInRoot` 校验；
  - `content: string` — 文件内容。
- **输出**：中文摘要：`已写入 <相对路径>（N 字节）`。
- **破坏性**：是。走确认门。
- **实现**：写入前对父目录 `mkdir -p`（递归创建缺失目录——agent 自维护嵌套产物的必备语义）。
- **错误处理**：越界/写入失败 → 中文错误字符串。

## 3. 装配与守卫

- [runner.ts](agent/chat/runner.ts) 在 `diagnoseTools` 之后追加：`...buildSystemTools({ page: options.page, model: options.model, projectRoot: options.outputRoot ?? process.cwd(), logger: this.logger, ensureBrowser: options.ensureBrowser })`。
- **子 Agent 归宿**：工具按名被 `partitionTools` 穷举分类——`read_file` / `analyze_screenshot`（只读白名单）→ planAgent；`execute_script` / `write_file`（破坏性）→ runAgent。确认门在 runner 层 `wrapWithConfirmGate` 统一套过，子 Agent 调用同样经人工确认。
- 沙箱根即 `outputRoot ?? process.cwd()`（实际为 pw-flows 仓库根）：`execute_script` 跑 `npx tsc` / `npx playwright test` 需要仓库根访问，故不设更窄边界、不加 maf/ 黑名单；对 maf/ 等敏感目录的写保护由逐次确认门承担（CLAUDE.md §7）。
- [capability-tools.ts](agent/chat/capability-tools.ts) `READONLY_OPS` 追加 `'read_file'`、`'analyze_screenshot'`。

## 4. 测试策略

单测文件 `agent/chat/system-tools.spec.ts`，Playwright runner 运行（与既有 chat 单测一致）：

| 用例 | 断言 |
|---|---|
| execute_script 正常命令 | 返回含退出码 0 与 stdout 内容 |
| execute_script 非零退出 | 返回对应退出码与 stderr |
| execute_script 超时 | 返回「执行超时」中文标注 |
| execute_script cwd 越界 | 返回路径越界错误，未执行 |
| execute_script 输出截断 | 超长输出被截断并带标注 |
| read_file 正常读取 | 返回内容 |
| read_file 越界/不存在 | 中文错误 |
| read_file 二进制拒绝 | 返回「二进制文件不支持读取」 |
| write_file 写入并回读 | 内容一致，摘要含字节数 |
| write_file 越界 | 被拒绝 |
| analyze_screenshot stub | stub page.screenshot 返回固定 base64、stub visionModel 返回固定文本；断言消息含 image_url 且问题文本透传 |
| analyze_screenshot 模型抛错 | 返回中文「模型不支持图像」提示 |
| analyze_screenshot 页面缺失且无懒连接 | 返回「浏览器未连接」 |
| write_file 嵌套路径自动建目录 | 父目录不存在时写入成功且内容一致 |
| partitionTools 分类 | 4 个新工具分别落入 plan/run 组，不抛「无法分类」 |
| 白名单判定 | `isDestructiveTool('read_file')/('analyze_screenshot') === false`；`('execute_script')/('write_file') === true` |

注入点：`exec` 命令执行器、文件读写（经临时目录实文件 IO，不 mock fs）、`page` stub、`visionModel` stub——与既有 chat 单测风格一致（stub 依赖、真实断言行为）。

## 5. 错误处理总则

- 所有工具对可预期失败（越界、超时、缺页面、模型不支持图像、文件不存在）一律**返回中文错误字符串**回喂模型，让模型自行修正重试，不向 ToolNode 抛异常（与 capability-tools/ops-tools 的「失败回喂」风格一致）。
- 唯有 `resolveInRoot` 内部抛错（实现约束），对外统一 catch 转字符串。
- 日志：`execute_script` / `write_file` 执行前经 runner 确认门记录；工具内部成功路径记一行中文摘要。
