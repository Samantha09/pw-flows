# LangGraph 错误处理与自愈回环的实证坑

实证日期：2026-10-20（deepseek 诊断埋点 + 错误自愈透出开发期间探针/测试实证）

## 1. 模型流中途抛错时，streamMode 'messages' 一个事件都不投递

**现象**：MockChatModel 先 yield 一个 chunk 再 throw，预期 runner 的 `handleStreamEvent` 至少收到
那条 chunk 的事件——实际零事件，错误直接从 `graph.stream()` 抛出。

**做法**：不要指望从流事件里追踪「当前正在执行的调用」的元数据（如出错位置）。最近活动命名空间
之类只能靠**上一次成功调用**的事件近似；错误发生在任何流事件之前时位置信息必然缺失。
写「错误归因」功能时按「近似、可缺失」设计，别按「精确」设计。

## 2. langgraph 0.2.74 出错/abort 时回滚未完成节点的产出

**现象**：abort 打断在 agent 节点产出了带 tool_calls 的 AI 消息之后，检查点里**根本没有**这条
AI 消息（下一个正常回合同步回来的历史是干净的）——悬空 tool_call 的场景在流式语义下不出现。

**做法**：「补封悬空 tool_calls」这类防御代码无法做端到端复现测试，只能 stub 检查点做单元验证；
也别再为「打断停在 tool 节点前」设计测试用例。封尾逻辑保留（廉价防御），但认知上它保护的是
框架未来版本可能改变的语义。

## 3. createReactAgent 收到纯文本回答即收束回合

**现象**：自愈测试里第一次模型调用返回纯文本（无 tool_calls），图直接 END——后续「再调模型」
的脚本根本没执行，测试假通过/假失败反复出现。

**做法**：需要图连续调模型的测试场景，第一次调用必须带 tool_calls（挂一个真实存在的注入工具），
让 ToolNode 回喂后再触发后续行为。

## 4. invoke 默认非流式，stream 才走 _streamResponseChunks

**现象**：`model.invoke()` 走 `completionWithRetry`（非流式），`model.stream()` 才走
`createStreamWithRetry`（流式）。两条网络路径都要埋点时两条都得覆写，只测一条会漏。

**做法**：埋点/拦截 ChatAnthropic 时以 `completionWithRetry` + `createStreamWithRetry` 两个
protected seam 为准（请求体是完整 Anthropic payload，做请求结构摘要最方便）；测试流式路径用
`model.stream()` 驱动，与 runner 生产路径（graph.stream）一致。

## 5. deepseek_company 端点忽略 thinking 参数，deepseek-flash-official 不产生 thinking

**现象**：显式传 `thinking:{type:'enabled'}` 响应也不带 reasoning_content（6 组探针 dbg20-24 实证）；
但真实会话中主管移交 exploreAgent 后报过 `400 reasoning_content must be passed back`。
合成探针覆盖不到真实触发条件。

**做法**：对「偶发、合成无法复现」的端点行为，别继续堆探针猜条件——在 seam 上埋结构化诊断
（响应 thinking 检测 + 400 请求结构摘要），等复现时直接拿证据。

## 6. 子图节点失败后的 updateState 会清掉 pending 任务，resume 静默收束

**现象**：runAgent 子图内模型调用失败后，自愈路径的 `graph.updateState(反馈)` + `next=null`
resume 让回合**静默结束**——失败节点不重驱、错误不抛出（用户视角回合正常完成）。同场景下
瞬时重试路径（只 `next=null`、不写 updateState）重驱完全正常。有无前置 interrupt 均复现
（2026-10-20 双对照探针实证）。supervisor 子图内失败则自愈正常——同为嵌套一层，行为不同，
确切检查点机制未查明。

**做法**：给失败节点「注入反馈再恢复」时，先探针确认 updateState 后检查点的 `next`/pending
任务状态；若 pending 被清，改用带 `checkpoint_ns` 的子图级 updateState 或换恢复手段。
在查明前，对子 Agent 失败场景的预期是「可能静默吞错」，透出测试要覆盖到子图层。
2026-10-20 修复（runner）：自愈 resume 段零流事件即收束 = updateState 未重驱，判定自愈未生效、
透出原始错误，绝不静默。注意这不是重驱成功——自愈对子图失败当前只会上报，不会自愈成功。
