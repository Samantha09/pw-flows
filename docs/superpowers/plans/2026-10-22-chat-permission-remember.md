# 聊天 Agent 权限「记住允许」（don't ask again，持久化）

日期：2026-10-22
状态：待审核
配套 spec：[2026-10-22-chat-permission-remember.md](../specs/2026-10-22-chat-permission-remember.md)
前置：2026-10-22-chat-permission-allowlist（已上线）

## 背景与目标

allowlist 上线后实测仍频繁弹确认。实测案例：`npx tsx scratch/probe-antd-pro6.ts 2>&1 | tail -80` 这类「跑脚本截输出」的只读形态，因带管道命中复合命令拦截而每次必问。用户裁决：确认框加「记住允许」并**持久化到 `agent.permissions.local.json`**，重启仍生效。

**目标**：三态答复（接受一次 / 拒绝 / 接受并记住）；派生规则入内存立即生效 + 落盘；复合命令按精确规则记住。
**非目标**：不做 deny；不自动扩内置集（本次不动只读清单）；TUI 显示异常（按键提示串行）另行排查。
**反目标**：复合命令前缀记住（拼接逃逸面）；整工具放行无 path 的 ops 工具；坏 JSON 覆盖用户文件。

## 文件结构

```
agent/chat/permissions.ts        # 修改：AllowRule.args、deriveAllowRule、serializeAllowRule、recordPermissionRule、parseRuleEntry 首个括号切分、isAllowed 先精确后复合再前缀
agent/chat/permissions.spec.ts   # 修改：新增用例
agent/chat/tool-guard.ts         # 修改：ConfirmRequest.rememberable + question 文案
agent/chat/runner.ts             # 修改：ConfirmAnswer 类型、permissionRules 提升为成员、grantPermission、resume 前 grant
agent/chat/repl.ts               # 修改：confirming 态收 'a'、resolveConfirm 三态
agent/chat/tui/confirm-dialog.ts # 修改：'a' 键 + rememberable 提示
agent/chat/tui/run-tui.ts        # 修改：onConfirm 三态透传
agent/chat/tui/app.ts            # 修改：onConfirm 类型
docs/superpowers/{plans,specs}/2026-10-22-chat-permission-remember.md
```

## 任务分解

1. TDD：permissions.spec 新用例先红（args 子集、格式扩展、derive 矩阵、serialize 往返、recordPermissionRule、精确规则匹配顺序）。
2. permissions.ts 实现 → 绿。
3. tool-guard + runner（grantPermission、三态）→ runner.spec 集成用例（'always' → 再次调用免确认 + 落盘 tmp 目录）。
4. repl + TUI 三态接线 + 各自 spec。
5. 验证：`npx tsc --noEmit`；`npx playwright test agent/chat --workers=1 --reporter=list`（TUI 层可收窄到相关 spec）。
6. 终审 + 台账。

## 验收标准

- 三态答复全链路：TUI 'a' 键 / REPL 'a' 输入 → grant → 内存规则立即生效 → local.json 追加（去重、坏 JSON 不覆盖）。
- 复合命令精确记住：同命令不再问；改参数/加拼接重新问。
- 存量 confirm mock（boolean 返回）零改动全绿。
- tsc 干净。

## 回滚方案

改动集中在确认链路 + permissions 扩展。回滚 = revert 各文件 diff。持久化的 local.json 是用户数据，回滚不删。
