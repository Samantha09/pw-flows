# 会话级目标站点设计（session-target-url）

日期：2026-10-20（v2，取代 2026-10-20-url-parameter-explore-design.md 的 URL 传递部分）
状态：待用户审核

## 1. 背景与问题

两件事叠加：

1. 用户在对话里说「探索 http://127.0.0.1:8000」，exploreAgent 实际打开的是
   login.env `BASE_URL` 指向的站点（172.16.53.199:8441）——对话中的 URL 没有
   任何机制流向探索节点（根因已实证：导航只认 `env.baseUrl`，见
   browser-session.ts:53、sitemap-explorer.node.ts:134）。
2. **用户设计立场（本 spec 的核心）**：`baseUrl` 不应该在配置文件里。
   login.env 属于 maf 主路线测试体系；**chat Agent 与 login.env 彻底解耦**——
   目标站点是「用户在对话里指哪打哪」的运行时状态，凭据平移到 agent.env。

## 2. 目标与非目标

### 2.1 目标

- chat Agent 不再读 login.env；目标站点 100% 来自会话：
  1. 对话输入中的 URL（turn 入口解析，lazy connect 前生效）；
  2. `/target <url>` 命令（显式设定，最高优先）；
  3. 带 `url` 参数的工具调用（explore_sitemap 等，写回会话目标）。
  三者都未设置时，首次需要页面的操作给出**明确中文报错**，而不是打开某个默认站。
- 凭据（LOGIN_USERNAME / LOGIN_PASSWORD / IGNORE_HTTPS_ERRORS /
  TEST_SERVICE_URL）平移到 agent.env，chat 入口从 agent.env 读。
- 探索外站（origin 与会话目标不同）跳过 performLogin（无表单会抛错，已实证），
  收尾导航回会话目标站。

### 2.2 非目标

- maf 主路线测试继续用 login.env，不动（用户明确：Agent 没有什么主路线）；
- 多目标并发 / 每目标独立登录态；
- 旧单体入口 agent/index.ts 的 loadLoginEnv 调用不动（非 chat 链路）。

## 3. 方案

### 3.1 状态归属：`AgentState.targetUrl?: string`（新字段）

节点本来就收 state，浏览器连接走 main.ts 的 ensureBrowser 闭包（可读
runner.state）——放在领域状态上两条链路天然都够得着，不新增平行状态源。

### 3.2 三个设置入口（收敛到同一字段）

| 入口 | 生效点 | 说明 |
|---|---|---|
| ① turn 入口解析 | `ChatRunner.turn()` 开头：`/https?:\/\/\S+/` 提取，存在则 `state.targetUrl = url` | 覆盖「对话给 URL → lazy connect」时序，先于任何工具执行 |
| ② `/target <url>` | repl/tui 命令 → `runner.setTarget(url)`（新方法：校验 http(s)://、剥尾斜杠、写 state） | 显式最高优先；HELP 文案说明 |
| ③ 工具 args.url | capability-tools `make()`：explore_sitemap 等带 url 参数的工具执行前写 `ctx.state.targetUrl` | 直接工具调用路径 |

### 3.3 消费改造（原 `env.baseUrl` 5 处中的 chat 链路部分）

- `browser-session.ts`：`start()` 不再 goto `env.baseUrl`；改由调用方传入：
  `ensureBrowser` 闭包读 `runner.state.targetUrl`，未设置抛
  `目标站点未设置：请先用 /target <url> 指定，或在对话中给出站点 URL`；
  `restart()` 同理。
- `sitemap-explorer.node.ts`：导航目标 = `config.target?.url ?? state.targetUrl`；
  两者皆空才报「目标站点未设置」。origin ≠ 会话目标时跳过 performLogin 与
  登录页回跳；节点 finally 把 page 导航回 `state.targetUrl`（恢复 ops 前提）。
- `scout-runner.node.ts`：同样从 `state.targetUrl` 取站点基准（现状读
  env.baseUrl 处）。
- `state.env` 保留凭据字段（username/password 等），chat 场景 `baseUrl` 为空串，
  不再作为导航依据。

### 3.4 凭据来源切换（main.ts）

- 新增 `loadChatEnv()`（env.ts）：从 agent.env 读
  `LOGIN_USERNAME / LOGIN_PASSWORD / IGNORE_HTTPS_ERRORS / TEST_SERVICE_URL`
  （沿用现有键名，迁移成本最小；agent.env 已在 main() 里 loadDotEnv）。
- `main.ts` 删除 `loadLoginEnv(process.env.ENV_FILE ?? 'login.env')`，改调
  loadChatEnv；缺 username/password 时抛中文错并提示补 agent.env。

### 3.5 提示词

- SUPERVISOR_SYSTEM_PROMPT：exploreAgent 描述补「目标站点以用户给出或 /target
  设定的 URL 为准（state.targetUrl）」；
- 欢迎横幅补 `/target` 用法。

### 3.6 错误处理

| 场景 | 处理 |
|---|---|
| 多 URL / 非法 URL | 取第一个；`new URL` 失败视为未提供 |
| 未设目标就调页面工具 | ensureBrowser 抛中文指引错（含 /target 提示） |
| 外站不可达 | 既有 wrapError 路径；节点 finally 导航回包 try/catch 忽略错误，不遮主错 |
| /target 后浏览器已在旧站 | 不改历史行为：后续 ensurePageReady 检测到 page 存活不重连；如需立即切换提示用户 /login 重连（文案注明） |

### 3.7 回滚

单 commit revert。login.env 与 maf 链路零改动，天然安全。

## 4. 测试策略

1. runner.spec：`turn 入口从输入解析 URL 写入 state.targetUrl`；
   `setTarget 校验并写入`；
2. repl.spec：`/target` 命令调 session.setTarget，非法 URL 报错；
3. capability-tools.spec：explore_sitemap 带 url → 节点前 state.targetUrl 已写；
4. sitemap-explorer.node.spec：target 取值链（config.target > state.targetUrl >
   报错）；外站跳过 performLogin；同 origin 登录路径回归；
5. browser-session.spec：start 未带目标抛中文错；带目标 goto 正确；
6. 全量 agent 套件 + tsc。

## 5. 验收标准

- 删掉 login.env 后 chat Agent 完整可用（凭据在 agent.env）；
- 「探索 http://127.0.0.1:8000」实跑：打开 8000、免登录探索、产出 page entity；
- 未给任何 URL 时调页面工具：明确报错而非打开默认站；
- 全量测试绿、tsc 0 错。
