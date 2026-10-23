# 聊天 Agent 运行产物统一目录 — 实施 plan

日期：2026-10-22
状态：已获用户批准（2026-10-22，附修订：`.` 开头隐藏目录 + 每会话随机码子目录 + 清理已有散落文件）
关联 spec：`docs/superpowers/specs/2026-10-22-agent-run-output-dir.md`

## 目标

把 Agent 运行产物（agent-run.log、批量侦察 *.dom.json）统一收敛到 `.agent-output/<会话随机码>/`（可用 `AGENT_RUN_DIR` 覆盖），仓库根不再散落运行产物；outputRoot 语义与生成源码、权限文件位置全部不变；清理根目录已有散落产物。

## 范围

- 改：agent/chat/runner.ts、agent/chat/main.ts（buildRunnerOptions）、agent/scout/batch-scout.ts、.gitignore
- 改测试：runner.spec.ts、diagnose-tools.spec.ts、batch-scout.spec.ts（只动断言落盘位置的用例）
- 不改：AgentLogger 类语义、scout-runner.node / page-miner.node（scout/ 子目录保持现状）、权限文件、生成源码位置

## 文件结构

```
agent/chat/runner.ts        # + runDir 选项与缺省解析（.agent-output/<随机码>）；logger/diagnoseTools 落点改 runDir；构造时回写 process.env.AGENT_RUN_DIR
agent/chat/main.ts          # buildRunnerOptions 无需新增参数（缺省逻辑即可）
agent/scout/batch-scout.ts  # runBatchScout 第三参 runDir；相对 outputFile 解析到 runDir ?? env ?? cwd
.gitignore                  # + .agent-output/
```

## 任务分解

### Task 1：runner 支持 runDir，日志落点收敛（RED→GREEN）

- RED：runner.spec 新增用例——显式 `runDir` 时 `agent-run.log` 落在 runDir 下；缺省时落在 `<tmp>/.agent-output/<8位hex>/agent-run.log`（构造后即断言目录形态）。
- GREEN：runner.ts 增加 `runDir?: string` 选项；构造时解析 `runDir ?? env.AGENT_RUN_DIR ?? resolve(outputRoot ?? cwd, '.agent-output', randomBytes(4).toString('hex'))` 并 mkdir；`new AgentLogger(解析后的 runDir)`；diagnoseTools logPath 传 `resolve(runDir, 'agent-run.log')`；`process.env.AGENT_RUN_DIR = runDir` 传给子进程；构造日志打印产物目录。

### Task 2：batch-scout 相对 outputFile 解析到 runDir（RED→GREEN）

- RED：batch-scout.spec 新增——相对 `./x.dom.json` 写到 runDir；绝对路径原样；不传 runDir 但有 AGENT_RUN_DIR 环境变量时写到该目录。
- GREEN：runBatchScout 增第三参 `runDir?: string`；写文件前 `path.resolve(runDir ?? process.env.AGENT_RUN_DIR ?? process.cwd(), target.outputFile)`；日志打印最终路径。

### Task 3：gitignore、清理与验证

- .gitignore 追加 `.agent-output/`。
- 清理仓库根散落产物：8 个 `*.dom.json` + `agent-run.log`（可再生，用户已批准清理）。
- `npx tsc --noEmit` 干净（除既有 default-demo 存量报错）。
- `npx playwright test agent/chat agent/scout --workers=1 --reporter=list` 全绿。

## 验收标准

- 从仓库根启动 chat agent 后，运行产物只出现在 `.agent-output/<随机码>/` 下，根目录不再新增 agent-run.log 或 *.dom.json。
- 显式传 runDir 或设 AGENT_RUN_DIR 时产物落在指定目录。
- 存量全部测试通过；tsc 干净。
- 沙箱根、权限文件、生成源码位置与改动前完全一致。

## 回滚方案

revert 本 plan 涉及的文件改动即可，无数据迁移、无配置变更。已清理的根目录历史产物不可恢复（均为可再生运行产物，重跑即可）。

## 已决问题（用户 2026-10-22 批复）

1. 目录名：`.agent-output/`（`.` 开头隐藏目录）。
2. 每会话随机码子目录：`randomBytes(4).toString('hex')`，同会话产物同目录。
3. 清理已有散落文件：批准，随 Task 3 执行。
