# 聊天 Agent 权限「记住允许」——接口规格

日期：2026-10-22
状态：待审核
配套 plan：[2026-10-22-chat-permission-remember.md](../plans/2026-10-22-chat-permission-remember.md)
前置：2026-10-22-chat-permission-allowlist（已上线）

## 1. 目标与背景

allowlist 上线后实测仍频繁弹确认（复合命令/未收录只读命令/每次 write_file）。用户裁决：确认框增加「记住允许」，**批准后持久化写入 `agent.permissions.local.json`**（对标 Claude Code don't ask again），重启仍生效。

## 2. 三态答复

`ConfirmAnswer = boolean | 'always'`（boolean 保持旧语义，存量 confirm mock 零改动）：

| 答复 | 语义 |
|---|---|
| `true` | 接受一次 |
| `false` | 拒绝 |
| `'always'` | 接受 + 派生规则入内存 + 落盘 local.json |

链路：TUI ConfirmDialog 加 `a` 键 / REPL confirming 态收 `a` → confirm 回调返回 `'always'` → runner 在 resume 前调 `grantPermission(tool, args)`。

## 3. 规则派生（deriveAllowRule）

| 工具/入参形态 | 派生规则 | 说明 |
|---|---|---|
| `execute_script` 简单命令（非复合） | `{tool, pattern: '<command> *'}` | 前缀放行同命令带更多参数；pattern 内 glob `*` 是字面字符（startsWith 不做展开），无歧义 |
| `execute_script` 复合命令（管道/&& 等） | `{tool, pattern: '<command>'}` **精确记住** | 实测高频场景（`cmd 2>&1 \| tail -80` 反复重跑）。**只允许精确**——前缀记住会让「前缀 + 拼接 `; rm -rf`」逃逸；精确规则只命中逐字符相同的命令（用户已批准过的那一条） |
| 其他工具、args 含字符串 `path` | `{tool, args: {path}}` | 子集匹配：放行对该路径的任意内容写入 |
| 其他工具、无 `path` | **null（不支持记住）** | 整工具放行过宽（ops 点击/填写等），UI 不显示 a 选项 |

**isAllowed 匹配顺序调整**：先判 `command === pattern`（精确，**不受复合命令拦截约束**）→ 再判复合（命中即跳过参数规则）→ 最后前缀。精确规则因此可覆盖复合命令，前缀规则仍被复合拦截保护。

## 4. AllowRule 扩展与文件格式

```ts
interface AllowRule { tool: string; pattern?: string; args?: Record<string, unknown> }
```

- `args` = 子集匹配：规则中每个键必须深等于工具入参对应键，未指定的键不限。
- 配置文件文本格式扩展（向后兼容）：
  - `read_file` — 工具级（不变）
  - `execute_script(npx tsc *)` — execute_script 字符串模式（不变）
  - `write_file({"path":"agent/chat/runner.ts"})` — JSON 对象子集规则（新增，任何工具可用）
- 解析：`(...)` 内容以 `{` 开头 → JSON.parse 为 args 规则；JSON 非法 → 加载期中文错（fail-loud 不变）。
  规则条目按**首个 `(` 切分**（工具名 = 之前部分，内容 = 首个 `(` 至末尾 `)` 之间），支持 pattern 内含括号（如复合命令的 `$(...)`）。
- 复合命令精确规则以 ` *` 结尾的边角（如 `grep 'x *'`）：派生时若 command 以 ` *` 结尾，退化为去星前缀（`...'x '`），避免被误判为前缀语义。

## 5. 持久化（recordPermissionRule）

- 写入 `cwd/agent.permissions.local.json`：读旧文件（缺→`{allow:[]}`）→ 尾部追加规则文本 → 去重 → 格式化写回。
- **坏 JSON 不覆盖**：解析失败返回 false + warn，内存规则仍生效（本次会话已记住，下次启动会 fail-loud 暴露坏文件——不替用户销毁文件内容）。
- 序列化（serializeAllowRule）：工具级=工具名；pattern=`tool(pattern)`；args=`tool(<JSON>)`（紧凑 JSON，键序稳定便于去重）。

## 6. 确认请求载荷

`ConfirmRequest` 增加 `rememberable: boolean`（tool-guard 计算：execute_script 简单命令 或 args 含 path → true），TUI/REPL 按此决定是否显示 `a` 选项。question 文案改为 `[y 确认 / n 取消]` + rememberable 时追加 `/ a 记住允许]`。

## 7. 测试策略

| 用例 | 断言 |
|---|---|
| args 子集匹配 | `{path}` 规则命中同 path 不同 content；不同 path 不命中；多键全中才命中 |
| 文件格式 | `write_file({"path":"x"})` 加载成 args 规则；坏 JSON args 抛中文错 |
| deriveAllowRule | 简单命令→前缀；复合命令→精确规则；含 glob/括号命令安全；以 ` *` 结尾的复合命令退化去星前缀；write_file→args{path}；无 path 工具→null |
| 精确规则匹配 | 复合命令（`\| tail -80`）命中自己的精确规则放行；前缀规则仍被复合拦截（`cmd \| tail -80 ; rm` 不命中） |
| serialize 往返 | 三种形态序列化后可解析回等价规则；复合命令精确规则往返无损 |
| recordPermissionRule | 新建/追加去重/坏 JSON 不覆盖且返回 false |
| runner 集成 | 'always' 答复 → 同工具再次调用不触发 confirm；规则写入 outputRoot 下 local.json |
| repl/tui | decidingLine/ConfirmDialog 的 'a' 解析为 'always'；rememberable=false 时无 a 提示 |
