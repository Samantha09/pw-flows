# 聊天 Agent 系统工具集（执行脚本 / 识图 / 文件读写）

日期：2026-10-21
状态：待审核

## 背景与目标

当前聊天 Agent（`agent/chat/`）的工具面很薄：browser-tools 只有 `restart_browser`，diagnose-tools 是 4 个诊断工具，能力工具 7 个均为节点封装。用户提出「agent 没有像执行脚本、识图这样的常用工具」，要求集成开源界现成的工具方案，避免重复造轮子。

调研结论（详见 specs）：

- 执行脚本：本地 `child_process` + 沙箱边界（限制工作目录在项目根内）即可满足，无需引入 E2B 等外部云服务依赖；
- 识图：已有 Playwright 页面会话，截图 → base64 → 多模态消息喂给视觉模型（Claude），几十行即可，无需引入 Agent-S 这类重型框架；
- 文件读写：agent 自我维护产物（page/route/spec）的必备基础工具。

**目标**：新增 4 个系统工具挂入 ChatRunner 主工具集，全部接入既有 HITL 确认门与脱敏机制，不改现有图结构与节点。

**非目标**：

- 不引入 MCP server、E2B、just-bash 等外部依赖（保持零新增运行时依赖）；
- 不新增 supervisor 工具分组类型（新工具按既有规则自然归入 plan/run 子 Agent，见下「关键设计点 6」）；
- 不做连续截图对比、录屏等高级视觉能力。

**反目标**：任何允许跳出项目根目录读写的路径逃逸；脚本执行无超时；视觉调用失败时报英文裸错。

## 方案概述

新增 [system-tools.ts](agent/chat/system-tools.ts)，导出 `buildSystemTools(ctx): StructuredToolInterface[]`，与 `buildCapabilityTools` / `buildOpsTools` 同层装配，在 [runner.ts:277](agent/chat/runner.ts#L277) 处并入 `this.tools`。

| 工具名 | 作用 | 破坏性 | 模型依赖 |
|---|---|---|---|
| `execute_script` | 本地执行 shell 命令，返回 exit code + 截断输出 | 是（走确认门，fail-closed 默认） | 无 |
| `analyze_screenshot` | 当前页面截图 + 自然语言提问 → 视觉模型回答 | 否（只读，入白名单） | 视觉模型（Claude） |
| `read_file` | 读取项目根内文本文件（≤64KB） | 否（入白名单） | 无 |
| `write_file` | 写入/覆盖项目根内文本文件 | 是（走确认门） | 无 |

关键设计点：

1. **路径沙箱**：`read_file` / `write_file` / `execute_script` 的 cwd/路径参数统一经 `resolveInRoot()` 解析为绝对路径并校验前缀必须在项目根内，否则返回中文错误。这是唯一的安全边界，宁可拒绝不误放。
2. **破坏性判定复用既有 fail-closed 机制**：`isDestructiveTool` 对未知名字默认返回 true，因此 `execute_script` / `write_file` 不加白名单即自动走 `confirmDestructive` 确认门；`analyze_screenshot` / `read_file` 显式加入 `READONLY_OPS`。
3. **识图模型选择**：默认 `createChatModel('anthropic')`（Claude 支持视觉）；当 `ANTHROPIC_API_KEY` 缺失时退回会话模型，模型不支持图像导致的调用失败被捕获并转换为中文错误提示（提示切换 provider 或设置 key）。该选择可经 ctx 注入覆盖。
4. **超时与截断**：脚本执行默认 30s 超时（上限 120s，入参可调）；stdout/stderr 各截断 4000 字符，防止超长输出撑爆上下文。
5. **懒连接复用**：`analyze_screenshot` 与能力工具同一模式——`PageHolder` + `ensureBrowser` 懒连接守卫，页面不可用时抛中文错回喂模型。
6. **子 Agent 归宿（修订，builder check #1）**：`partitionTools` 按名穷举分类且未分类即抛错，不存在「只进主会话」的挂法。按既有分类规则：`read_file` / `analyze_screenshot`（只读白名单）自动归入 **planAgent**，`execute_script` / `write_file`（破坏性）自动归入 **runAgent**——语义恰好合理（规划者读文件/看截图，执行者跑脚本/写产物），确认门在 runner 层统一套过，子 Agent 调用同样经人工确认。本方案接受该归宿，不新增分组类型。
7. **沙箱边界（修订，builder check #2）**：`projectRoot = outputRoot ?? process.cwd()`，实际即 pw-flows 仓库根。`execute_script` 跑 `npx tsc` / `npx playwright test` 本来就要求仓库根访问，故不设更窄边界、不加 maf/ 黑名单（对 maf/ 的写保护由逐次确认门承担，符合 CLAUDE.md §7）；`resolveInRoot` 仍挡住根外逃逸。
8. **进程组杀除（修订，builder check 实现风险）**：`exec` 用 `detached: true` 起进程，超时/出错时 `process.kill(-child.pid, ...)` 杀整个进程组，避免只杀 shell 留下 `npx`/`playwright` 孙进程悬挂管道导致超时无法如期 resolve。
9. **`write_file` 自动建目录（builder check #3）**：写入前 `mkdir -p` 父目录——agent 自维护嵌套产物（pages/routes/specs）的必备语义。

## 文件结构

```
agent/chat/
├── system-tools.ts        # 新增：4 个系统工具 + buildSystemTools
├── system-tools.spec.ts   # 新增：单测
├── capability-tools.ts    # 修改：READONLY_OPS 追加 read_file / analyze_screenshot
└── runner.ts              # 修改：装配 system-tools 并入 this.tools
docs/superpowers/plans/2026-10-21-chat-system-tools.md   # 本文件
docs/superpowers/specs/2026-10-21-chat-system-tools.md   # 接口规格
```

## 任务分解

1. **specs**：编写接口规格（工具 schema、错误处理、测试策略）——随本 plan 一并提交审核。
2. **实现 system-tools.ts**：4 个工具 + `SystemToolsContext`（`{ page, model, projectRoot?, logger?, ensureBrowser?, visionModel? }`）+ `resolveInRoot` 沙箱校验。
3. **修改 capability-tools.ts**：`READONLY_OPS` 追加 `read_file`、`analyze_screenshot`。
4. **修改 runner.ts**：构造 `buildSystemTools(...)` 并入工具数组（置于 diagnoseTools 之后）。
5. **单测 system-tools.spec.ts**：
   - 路径逃逸用例（`../`、绝对路径越界）必须被拒绝；
   - 脚本执行：超时、exit code、输出截断、孙进程随进程组被杀（以 `sh -c 'sleep 60'` 之类的命令验证超时路径可如期返回）；
   - 识图：stub page.screenshot 与 stub 视觉模型，断言图像消息结构；模型抛错时返回中文提示；
   - 白名单：`isDestructiveTool('read_file') === false`、`isDestructiveTool('execute_script') === true`；
   - 分组：`partitionTools` 能正常分类 4 个新工具（read_file/analyze_screenshot → plan 组，execute_script/write_file → run 组），不抛「无法分类」。
6. **验证**：`npx tsc --noEmit`；`npx playwright test agent/chat/system-tools.spec.ts agent/chat/capability-tools.spec.ts agent/chat/runner.spec.ts --workers=1 --reporter=list`（按既有 memory 约定，精确指定 spec，不整跑 agent 目录）。

## 验收标准

- `npx tsc --noEmit` 通过；
- 新增及受影响的 spec 全部通过；
- 主会话中 LLM 可调用 4 个新工具：`write_file`/`execute_script` 触发确认门，`read_file`/`analyze_screenshot` 直接放行；
- 项目根外路径访问全部被拒并返回中文错误；
- 不改动 maf/ 及 nodes/ 下既有稳定代码。

## 回滚方案

全部为新增文件 + 两处小改动（白名单集合、工具装配一行数组展开）。回滚 = `git revert` 提交或手动移除装配行与白名单条目，无数据迁移、无状态格式变更，不影响既有工具与图结构。
