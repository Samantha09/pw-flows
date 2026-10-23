# 聊天 Agent 运行产物统一目录 — 设计 spec

日期：2026-10-22
状态：已获用户批准（2026-10-22，附三处修订：`.` 开头隐藏目录、每次会话随机码子目录、清理已有散落文件）
关联 plan：`docs/superpowers/plans/2026-10-22-agent-run-output-dir.md`

## 1. 背景与问题

当前 Agent 每次运行的产物散落在仓库根目录：

- `agent-run.log`（AgentLogger + diagnoseTools 两处写入）
- 8 个 `*.dom.json`（scout/run.ts 生成的批量侦察脚本，经 batch-scout 按相对路径 `./x.dom.json` 写入 cwd）

`outputRoot` 身兼三职——系统工具沙箱根、权限配置文件目录、生成源码根——不能改指向，否则沙箱和生成代码的相对导入会全部破坏。因此引入独立的**运行产物目录 runDir**，与 outputRoot 解耦。

## 2. 目标

- Agent 运行产物（日志、批量侦察 dom.json）统一写入一个目录，仓库根不再出现散落的运行产物。
- 不改 outputRoot 语义；沙箱、权限文件、生成源码位置全部不变。
- 默认目录免配置即可用；高级用户可用环境变量覆盖。

## 3. 非目标

- 不迁移 routes/、scout/、test-results/、report/、debug-output/ 等已有子目录（它们已在目录内，且分属交付物或 Playwright 约定）。
- 不动生成源码（route/spec、maf/modules/agent-generated）的位置——它们是交付物。
- 不动权限文件位置（agent.permissions.json / agent.permissions.local.json 仍在仓库根）。
- 不自动删除已散落在根目录的历史文件（删除/移动用户文件需单独确认）。

## 4. 设计

### 4.1 runDir 定义

- 新选项 `ChatRunnerOptions.runDir?: string`。
- 缺省解析顺序：`options.runDir` → 环境变量 `AGENT_RUN_DIR` → `resolve(outputRoot ?? process.cwd(), '.agent-output', <会话随机码>)`。
- **会话随机码**：每个 ChatRunner 实例构造时用 `randomBytes(4).toString('hex')`（8 位十六进制）生成一次，同一会话的所有产物落在同一随机码子目录；跨会话天然隔离，无需清理上一次的产物。
- 解析后 `fs.mkdirSync(runDir, { recursive: true })` 确保存在。
- runner 构造时把解析结果写回 `process.env.AGENT_RUN_DIR`，execute_script 的子进程（spawn 默认继承环境）因此把 scout 等脚本产物写进同一会话目录。

### 4.2 日志落点

- `ChatRunner` 构造时解析 runDir 并 `new AgentLogger(runDir)`（替代现在的 `options.outputRoot`）；构造日志打印「运行产物目录：<绝对路径>」便于定位。
- `buildDiagnoseTools` 的 logPath 缺省值改为 `resolve(runDir, 'agent-run.log')`（runner.ts 中传入）。
- `AgentLogger` 类本身不改语义——它只负责「给定目录写 agent-run.log」，调用方传入哪个目录即哪。

### 4.3 批量侦察 dom.json 落点

- `batch-scout.ts` 的 `runBatchScout(config, agentConfig?, runDir?)` 增加第三参。
- `target.outputFile` 为相对路径时，解析到 `runDir ?? process.env.AGENT_RUN_DIR ?? process.cwd()` 下；绝对路径保持不变。
- `scout/run.ts` 等已生成脚本无需改动（配置里仍是 `./x.dom.json`，解析行为后移到 batch-scout）。
- 打印日志时输出最终绝对路径，方便定位。

### 4.4 其他接线

- `buildRunnerOptions`（agent/chat/main.ts）不新增 CLI 参数，只保证 runDir 缺省逻辑生效；`AGENT_RUN_DIR` 为覆盖口。
- `.gitignore` 追加 `.agent-output/`。
- `agent.permissions.example.json` 无需变更（沙箱根不变）。
- 清理（随实现一次执行）：删除仓库根已散落的 8 个 `*.dom.json`、`agent-run.log`；均为可再生运行产物。

## 5. 错误处理

- runDir 创建失败（权限等）：让 mkdir 的原生错误向上抛，启动即失败优于运行中静默写歪。
- `AGENT_RUN_DIR` 指向的路径不存在：自动创建（mkdir recursive），不报错。
- 绝对路径 outputFile 不受 runDir 影响（向后兼容显式指定路径的用法）。

## 6. 测试策略

- runner.spec：`runDir` 传入时 AgentLogger 文件落在 runDir 下；缺省时落在 `<tmp>/agent-output/agent-run.log`。
- diagnoseTools 集成：logPath 缺省跟随 runDir。
- batch-scout.spec：相对 outputFile 解析到 runDir；绝对路径原样。
- 存量测试不传 runDir 的必须零改动编译并通过（缺省路径变化只影响写盘位置，不影响断言——凡断言 agent-run.log 位置的用例改用显式 runDir）。
- `npx tsc --noEmit` 干净；`npx playwright test agent/chat agent/scout --workers=1 --reporter=list` 全绿。

## 7. 回滚

改动集中在 runner.ts / main.ts（buildRunnerOptions）/ batch-scout.ts / .gitignore 四处，均为增量可选参数，回滚即 revert，无数据迁移。历史已写入根目录的 agent-run.log 与 dom.json 不受本次改动影响。
