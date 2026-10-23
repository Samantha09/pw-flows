# 聊天 Agent 权限 allowlist——接口规格

日期：2026-10-22
状态：待审核
配套 plan：[2026-10-22-chat-permission-allowlist.md](../plans/2026-10-22-chat-permission-allowlist.md)

## 1. 模块接口（agent/chat/permissions.ts）

```ts
/** 免确认规则（已解析形态）。 */
export interface AllowRule {
    /** 工具名（精确）。 */
    tool: string;
    /**
     * 参数模式：仅 execute_script 支持，匹配其 command 字段。
     * 尾「 *」= 前缀匹配；无「*」= 精确匹配。undefined = 工具级放行（任意参数）。
     */
    pattern?: string;
}

/** 内置默认放行集（常量）：只读工具整体放行 + 常用只读 shell 前缀（复合命令不享受，见 spec §3）。 */
export const BUILTIN_ALLOW_RULES: AllowRule[];

/**
 * 从双文件加载用户规则：cwd/agent.permissions.json + cwd/agent.permissions.local.json；
 * 缺文件=空。返回「用户规则在前、内置规则殿后」的合并数组（命中即放行，顺序无影响语义）。
 */
export function loadPermissionRules(cwd?: string): AllowRule[];

/** 命中任一规则即 true；解析失败/模式异常/复合命令按 false（fail-closed）。 */
export function isAllowed(tool: string, args: Record<string, unknown>, rules: AllowRule[]): boolean;

/** 复合命令判定：含 ; && || | 换行 反引号 $( > < 任一即 true（不享受参数级前缀放行）。 */
export function isCompoundCommand(command: string): boolean;
```

## 2. 规则文本格式（配置文件内）

| 形式 | 含义 |
|---|---|
| `read_file` | 工具级：read_file 任意参数放行 |
| `execute_script(npx tsc *)` | 参数级：execute_script 的 command 以 `npx tsc ` 开头即放行 |
| `execute_script(ls)` | command 精确等于 `ls` 放行 |
| `run_tests(./a.spec.ts)` | **加载期抛错**：参数级规则仅支持 execute_script |

## 3. 匹配语义

- 模式去首尾空格；尾部 ` *`（空格+星）触发前缀匹配，匹配文本为模式去掉尾 ` *` 的部分；否则精确相等。
- 大小写敏感；空 pattern（`execute_script()`）按「command 为空串才放行」处理，属合法但几乎无用。
- `args.command` 非字符串（缺省/类型不符）→ 不匹配。
- 规则数组为空 → 恒 false（行为同现状）。
- **复合命令不享受前缀放行**（防 `git status && rm -rf` 逃逸）：command 含 `;` `&&` `||` `|` 换行 反引号 `$(` `>` `<` 任一即视为复合/危险命令，参数级规则一律不匹配，交确认门。该约束对内置规则与用户规则同等生效。

## 3.1 内置默认放行集（BUILTIN_ALLOW_RULES，代码常量）

对标 Claude Code 的自动放行行为，缺省合并进规则集（**优先级最低**：用户规则可增放更宽的模式，不能撤掉内置项——内置项本身只读，无撤除必要）：

| 类别 | 内置项 |
|---|---|
| 只读工具整体放行 | `read_file`、`read_agent_log`、`get_session_state`、`analyze_screenshot`、`appCardExists`、`discoverAppInterfaces` |
| 常用只读 shell 前缀 | `execute_script(ls)`、`execute_script(ls *)`、`execute_script(cat *)`、`execute_script(head *)`、`execute_script(tail *)`、`execute_script(pwd)`、`execute_script(wc *)`、`execute_script(grep *)`、`execute_script(echo *)`、`execute_script(git status *)`、`execute_script(git log *)`、`execute_script(git diff *)`、`execute_script(git show *)`、`execute_script(npx tsc --noEmit)`、`execute_script(npx tsc --noEmit *)`、`execute_script(npx playwright test *)` |

- 内置集只增不减、只含只读语义前缀；**入选硬约束：单命令形态（无任何 shell 元字符）也只读**——`find`（`-delete`/`-exec` 可删可执行）、`git branch`（`-D`/`-m` 写）、`npx tsc` 宽前缀（`--outFile` 覆写文件）均被终审剔除，用户确有需要可在配置文件自行添加。新增内置项须过 review + 白名单单测。
- 与 READONLY_OPS 的关系：后者是「工具名级」旧机制（只读工具本来就不走确认门）；内置集把同等待遇扩展到 `execute_script` 的**命令内容级**，这是本特性的核心价值。
- 复合命令约束（§3）对内置前缀同样生效：`git status && echo x` 不因命中 `git status *` 而放行。

## 4. 加载错误处理（构造期 fail-loud）

| 场景 | 行为 |
|---|---|
| 文件不存在 | 跳过（空规则贡献） |
| JSON 解析失败 | 抛 `权限配置解析失败（<文件>）：<原始错误>` |
| 顶层非对象 / allow 非字符串数组 | 同上抛中文错 |
| 规则条目无法解析（空串、无工具名、非 execute_script 带参数模式） | 同上抛中文错，带条目原文 |

## 5. 接入语义

- runner `wrapWithConfirmGate`：`confirmDestructive(name, args, { autoApprove: options.autoApprove || isAllowed(name, args, this.permissionRules) })`。
- `ChatRunnerOptions.permissionRules?: AllowRule[]`；缺省构造时 `loadPermissionRules()`（cwd = outputRoot ?? process.cwd，与系统工具沙箱根一致）。
- main.ts `buildRunnerOptions`：`permissionRules: opts.permissionRules ?? loadPermissionRules(...)`。
- 优先级：全局 autoApprove > allowlist > 确认门。

## 6. 测试策略

| 用例 | 断言 |
|---|---|
| 双文件合并加载 | local 与共享文件规则并集，去重不去义 |
| 缺文件 | 不抛错，返回内置集（§3.1：缺省即合并内置集） |
| 坏 JSON / 非法结构 / 非 execute_script 参数模式 | 抛中文错且信息含文件名/条目 |
| 工具级精确名 | `isAllowed('reset_conversation', {}, rules)` true；其他工具 false |
| 前缀模式 | `execute_script(npx tsc *)` 命中 command=`npx tsc --noEmit`，不命中 `npx tsx` |
| 精确 command 模式 | 仅完全相等命中 |
| command 缺失/非字符串 | false |
| 空规则 | 恒 false |
| 内置集生效 | 不传配置文件时，`execute_script('git status')`、`read_file(...)` 仍放行（内置规则）；`execute_script('rm x')` 不放行 |
| 复合命令逃逸防护 | `git status && rm -rf /` 不命中 `git status *`（走确认门）；含 `$(`、反引号、重定向、管道、换行同理 |
| 内置集不含写命令 | `BUILTIN_ALLOW_RULES` 逐项断言无 rm/mv/git add/git commit 等写前缀 |
| runner 集成：命中放行 | 破坏性工具在 allowlist 内时不触发 confirm 回调、副作用执行 |
| runner 集成：不命中仍确认 | confirm 回调被调用，拒绝则副作用不执行 |
| 回归：无配置文件 | 既有破坏性确认用例全绿（行为零变化） |
