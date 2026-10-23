# DeepSeek 公司端点 Provider 设计

日期：2026-10-19
状态：待审核

## 背景

`agent.env` 中已配置公司内网 DeepSeek 端点三件套：

- `ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY`（公司网关 base URL）
- `ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY`（Bearer token）
- `ANTHROPIC_MODEL_DEEPSEEK_COMPANY`（模型名，含 `[1M]` 上下文标记）

但 `agent/llm/chat-model.ts` 的 `ChatProvider` 目前只有 `'claude' | 'kimi'`，
`AGENT_LLM_PROVIDER=deepseek_company` 会落入 kimi 分支并报缺 `ANTHROPIC_AUTH_TOKEN_KIMI`。
用户要求对话式 Agent 走该端点。

## 目标

`buildChatModel` 支持 `deepseek_company` provider：读取上述三个环境变量构造
`ChatAnthropic`（该端点为 Anthropic  Messages 兼容协议，复用现有 OMIT_TOP_P_AND_K 哨兵）。
`agent.env` 中 `AGENT_LLM_PROVIDER` 改为 `deepseek_company`。

## 接口与行为

- `ChatProvider` 扩展为 `'claude' | 'kimi' | 'deepseek_company'`。
- `buildChatModel(env, 'deepseek_company')`：
  - `apiKey = env.ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY`，缺失时抛中文错误（提示变量名）；
  - `anthropicApiUrl = env.ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY`（必填，无默认值——公司端点地址不应硬编码）；
  - `model = env.ANTHROPIC_MODEL_DEEPSEEK_COMPANY`（必填，无默认值——模型名随网关侧配置变化，含 `[1M]` 这类标记，不写死）。
  - `maxTokens`、`invocationKwargs` 与 kimi 分支一致。
- `agent/cli.ts` scan-ops 的 `--llm-provider <claude|kimi>` 选项说明扩展为 `<claude|kimi|deepseek_company>`（值本就透传 env，只需放开 commander 校验）。

## 非目标

- 不改默认 provider（仍为 `kimi`，未设置时行为不变）。
- 不改 chat 子命令（chat 本就只读 `AGENT_LLM_PROVIDER` env，无 commander 限制）。
- 不动 `agent.env` 中任何凭据值，仅改 `AGENT_LLM_PROVIDER` 一行。

## 错误处理

| 场景 | 行为 |
| --- | --- |
| 缺 `ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY` | 抛 `未找到 DeepSeek 公司端点凭据：请在 agent.env 中配置 ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY…` |
| 缺 `ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY` | 抛错提示配置该变量（不回落 kimi 默认端点） |
| 缺 `ANTHROPIC_MODEL_DEEPSEEK_COMPANY` | 抛错提示配置该变量 |

## 测试策略

`agent/llm/chat-model.spec.ts` 追加（TDD）：

1. `deepseek_company` 分支按三环境变量构造端点/模型/token，且 `invocationParams()` 不携带 top_p/top_k。
2. 缺 token / 缺 base URL / 缺 model 分别抛中文错误并点名变量名。
3. `AGENT_LLM_PROVIDER=deepseek_company` 经 env 选择该分支（不经显式参数）。
4. 既有 claude/kimi 测试不回退。
