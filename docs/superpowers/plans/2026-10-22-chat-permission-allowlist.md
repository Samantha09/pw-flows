# 聊天 Agent 权限 allowlist（参考 Claude Code permissions.allow）

日期：2026-10-22
状态：待审核

## 背景与目标

用户要求参考 Claude Code 的权限机制（`settings.json` 的 `permissions.allow`）给 pw-flows chat agent 加同款功能：配置文件声明免确认规则，确认门命中即放行，不再逐次弹确认。现状是 all-or-nothing——只有 `--yes`/autoApprove 全局裸奔开关，没有精细 allowlist。

**目标**：

- 新增 `agent/chat/permissions.ts`：规则加载 + 模式匹配，fail-closed；
- **内置默认放行集**（对标 Claude Code 自动放行行为）：`read_file`/`read_agent_log`/`analyze_screenshot` 等只读工具整体放行 + `execute_script` 的常用只读命令前缀（`ls`/`cat`/`git status`/`git log`/`npx tsc`…），让「读项目文件、看状态」类操作**默认零询问**；
- **复合命令逃逸防护**：command 含 `;` `&&` `||` `|` 重定向 反引号 `$(` 换行 即不享受前缀放行，一律交确认门（防 `git status && rm -rf`）；
- 配置双文件：项目根 `agent.permissions.json`（可提交，团队共享）+ `agent.permissions.local.json`（个人，gitignore），用户规则与内置集合并生效；
- 接入 `wrapWithConfirmGate`：allowlist 命中 → 视同 autoApprove 放行；不命中 → 原确认门不变；
- 既有全局 `autoApprove` 保留且优先级最高（向后兼容）。

**非目标**：不做 deny/ask 规则（Claude Code 有，agent 现阶段只有确认门一种拦截，deny 无落点）；不做 WebFetch/MCP 类权限（agent 暂无这些工具）；不改 `isDestructiveTool` 判定。

**反目标**：模式匹配歧义时放行（必须 fail-closed）；配置坏 JSON 时静默当空规则（必须启动期中文报错）。

## 方案概述

### 规则格式（对齐 Claude Code 习惯）

```json
{ "allow": ["execute_script(npx playwright *)", "execute_script(npx tsc *)", "reset_conversation"] }
```

- **精确工具名**（`"reset_conversation"`）：该工具任意参数免确认；
- **参数模式**（`"execute_script(<command 模式>)"`）：仅对 `execute_script` 开放，匹配其 `command` 字段；模式尾 ` *` 为前缀匹配，无 `*` 为精确匹配；
- 其他工具带 `(...)` 参数模式 → 加载期抛中文错（不支持参数级规则）。

### 关键设计点

1. **fail-closed**：加载失败（坏 JSON、参数模式用在非 execute_script 工具上）在构造期抛中文错，宁可启动失败不静默放开；匹配任何不确定 → 不放行。
2. **内置集只读**：`BUILTIN_ALLOW_RULES` 仅含只读工具名与只读 shell 前缀，代码常量、只增不减，新增须过 review；用户规则在前、内置殿后合并（命中即放行，顺序无语义影响）。
3. **复合命令不享受前缀放行**：`isCompoundCommand` 判定含 `;` `&&` `||` `|` 重定向 反引号 `$(` 换行的 command 直接交确认门，内置与用户规则同等约束——这是前缀匹配的安全底线。
4. **接入点唯一**：[runner.ts](agent/chat/runner.ts) `wrapWithConfirmGate` 内 `confirmDestructive(name, args, { autoApprove })` 扩为 `{ autoApprove: autoApprove || isAllowed(name, args, rules) }`，确认门其余逻辑零改动。
5. **规则注入**：`ChatRunnerOptions.permissionRules?: AllowRule[]`，缺省 `loadPermissionRules()` 按 cwd 读双文件并合入内置集；main.ts `buildRunnerOptions` 加载传入。
6. **空文件/缺文件** = 仅内置集生效（read_file/git status 等只读操作零询问，写操作照常确认）；与改造前相比，纯减少询问、不新增任何放行面。
5. `agent.permissions.local.json` 加入 `.gitignore`；`agent.permissions.json` 给一份 example（含 npx tsc/playwright 常见项）。

## 文件结构

```
agent/chat/permissions.ts        # 新增：AllowRule 类型 + loadPermissionRules + isAllowed
agent/chat/permissions.spec.ts   # 新增：单测
agent/chat/runner.ts             # 修改：wrapWithConfirmGate 接入 isAllowed（一行）
agent/chat/main.ts               # 修改：buildRunnerOptions 加载规则传入
agent/permissions.example.json   # 新增：示例配置
.gitignore                       # 修改：忽略 agent.permissions.local.json
docs/superpowers/plans/2026-10-22-chat-permission-allowlist.md
docs/superpowers/specs/2026-10-22-chat-permission-allowlist.md
```

## 任务分解

1. **specs**：接口/匹配语义/错误处理/测试策略（随本 plan 提交）。
2. **TDD**：permissions.spec.ts 全量用例先红；runner.spec 补「allowlist 命中放行破坏性工具不 interrupt」「不命中仍走确认」两例先红。
3. **实现 permissions.ts** → 跑绿。
4. **接入 runner + main** → 全量绿。
5. **example + gitignore**。
6. **验证**：`npx tsc --noEmit`；`npx playwright test agent/chat/permissions.spec.ts agent/chat/runner.spec.ts --workers=1 --reporter=list`。

## 验收标准

- 双文件加载、缺文件容错、坏 JSON 中文报错；
- 内置集生效：无配置文件时 `git status`/`cat`/`ls`/`npx tsc` 及 read_file 等只读操作免确认，`rm`/`git push` 等仍确认；
- 复合命令（`&&`/`;`/管道/重定向/`$(`）不享受前缀放行；
- 精确名/前缀模式匹配正确，fail-closed 不误放；
- allowlist 命中时破坏性工具不触发 interrupt；autoApprove 全局开关行为不变；
- tsc 干净。

## 回滚方案

新增模块 + runner/main 各一行接入 + 配置文件。回滚 = 移除接入行，permissions.ts 留而无害。无状态格式变更。
