# Agent 子进程管理两个实证坑（2026-10-22，chat 系统工具 execute_script 翻车沉淀）

## 坑 1：`exec`/`spawn` 的 `close` 事件会被逃逸孙进程永久吊住

**现象**：agent 的「执行脚本」工具超时后 Promise 迟迟不 resolve，整个对话回合卡死。

**根因**：`exec` 回调与 `spawn` 的 `close` 事件都要等 stdio 管道全部关闭才触发。命令若 fork 出
detached/nohup 化的孙进程并继承管道（如自 daemon 化的 dev server），杀树时它已 reparent 逃出
`pgrep -P` 视野，管道一直被持有 → `close` 永远不触发。

**实证**：`node -e "spawn('sleep',['30'],{stdio:'inherit',detached:true}).unref(); ..."` 这类命令
在杀树后管道仍被 sleep 持有。

**正确做法**：
- 用 **`exit` 事件**收尾（直接子进程结束即触发，不等 stdio）；
- 超时路径加**硬兜底 settle**（杀树后 N 秒强制返回），绝不悬挂调用方；
- 输出用**增量缓冲**自收（`data` 事件累加），不依赖 exec 的内置 buffer，超时也能带回部分输出。

## 坑 2：macOS 上 `detached: true` + `kill(-pid)` 进程组杀除不可靠

**现象**：`process.kill(-child.pid, 'SIGKILL')` 抛 `ESRCH`，组根本不存在，超时形同虚设。

**根因**：实测 macOS 下 Node `detached` 创建进程组的语义与 Linux 不一致，负 pid 杀组找不到目标。

**正确做法**：递归杀树（`pgrep -P` 找直接子进程，先子后父，macOS/Linux 自带 pgrep，零依赖），
再 `child.kill('SIGKILL')` 兜底。成本：杀树与新建孙进程间的极端竞态可能漏杀，靠坑 1 的
`exit` 事件 + 硬兜底兜住，不悬挂。

## 附带：信号终止别默认报退出码 0

`exec` 回调里 `error.code` 在信号杀死时为 `null`，`?? 0` 会把 OOM-kill/外部 pkill 误报成
「退出码 0，测试通过」。`spawn` 的 `exit` 事件直接给 `(code, signal)`，有 signal 就报
「被信号 X 终止」。

## 附带：路径沙箱 lexical 校验必须先于 realpath

越界路径往往不存在，若先 `realpathSync` 会被 ENOENT 抢先，把「路径越界」报成「文件不存在」。
顺序：① `resolve` 后 lexical 前缀 → ② `realpathSync` 后前缀（防符号链接逃逸）。

## 附带：Playwright 测试里 `node:fs/promises` 命名导入为 undefined

`import { readFile } from 'node:fs/promises'` 在 Playwright 转译下拿到 undefined（`node:child_process`
不受影响）；同步 `node:fs` API 正常。chat 工具开发统一用同步 fs（与 diagnose-tools 一致）。

