# LangGraph 图通道播种缺口：测试全绿但运行时必失败

实证日期：2026-10-22（「对话给 URL 探索仍报目标站点未设置」实跑翻车）

## 现象

chat Agent 对话里贴 `http://127.0.0.1:8000`，`turn()` 入口①按 spec 解析写入 `runner.state.targetUrl`，
单测全绿；但实跑 exploreAgent 仍抛「目标站点未设置」。`/target` 命令同病。

## 根因

chat 架构里有两份「状态」：

1. `runner.state`——Runner 持有的可变领域对象（AgentState），工具闭包直读；
2. **图状态通道**——LangGraph 检查点里的 `channel_values`，节点经 `state.xxx` 读到的就是它。

`turn()` 喂图只带 `DOMAIN_STATE_KEYS` 白名单（`pickDomain` 抽取，undefined 丢弃）。
`targetUrl` 写进了对象 1，但既不在 `DOMAIN_STATE_KEYS` 里、`ChatStateAnnotation` 也没定义该通道，
所以对象 2 永远拿不到——探索节点（`sitemap-explorer.node.ts` 读 `state.targetUrl`）必然抛错。

存量测试只断言 `runner.state.targetUrl`（对象 1），断言不到播种链路，假绿。

## 正确做法

- 给图加领域字段时**三处同时改**：`ChatStateAnnotation` 通道定义 + `DOMAIN_STATE_KEYS` 白名单 +
  （如有）`AgentState` 类型字段；缺一即「写进去但没人收到」。
- 单测要断言**图检查点**而非内存对象：`turn()` 后从注入的 MemorySaver `getTuple` 读
  `checkpoint.channel_values.xxx`——这是节点真实看到的值（本修复的 RED 用例即此形态）。
- 判断某字段该放哪侧：节点（图内）消费 → 必须进通道；仅工具闭包（图外）消费 → 对象即可。

关联：[langgraph-error-self-repair.md](langgraph-error-self-repair.md)（同图内机制坑）、
[agent-subprocess-management.md](agent-subprocess-management.md)
