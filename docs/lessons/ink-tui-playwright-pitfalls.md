# ink TUI 接入 Playwright 测试链路的五个坑（2026-10-19 实证）

chat TUI（ink 4.4.1 + React 18.3.1）开发与测试过程中逐个实跑翻车后定位的坑，
新增/修改 `agent/chat/tui/` 下代码前先读本篇。

## 1. ink 依赖 yoga-layout 的 top-level await → CJS 直接 require 必炸

**现象**：`require('ink')` 报 `require() cannot be used on an ESM graph with top-level await`（ink 4.x/5.x 一样）。

**做法**：
- 运行/测试入口若可接受 ESM：把组件目录做成 ESM 子包（该目录放 `package.json {"type":"module"}`），tsx/tsc/Playwright 均按边界解析。
- 从 CJS 边界（如 `agent/chat/main.ts`，根 package 是 commonjs）加载：只能用**动态 `import()`**，静态 import 编译出的 require 在 Node 24 下对带 TLA 的 ESM 也不可用（`ERR_REQUIRE_ASYNC_MODULE`）。已探针实证 `.mts`/`.cts` 两侧 dynamic import 均可。

## 2. Playwright 测试链路里禁止 JSX

**现象**：组件渲染报 `Objects are not valid as a React child (found: object with keys {__pw_type,...})`。

**原因**：Playwright 会把测试链路加载的所有 `.tsx` 的 `jsxImportSource` 重写成自带的 CT runtime，产出非 React 元素。

**做法**：所有被 Playwright 加载的组件/测试文件一律 `React.createElement`（`const h = React.createElement`），文件用 `.ts` 不用 `.tsx`。tsconfig 里的 `jsx` 配置救不了 Playwright 的强制重写。

## 3. ink 的 `waitUntilExit` 在 fake 流环境下会自发 resolve

**现象**：`render()` 后 ~50ms 内 `waitUntilExit` 未经任何 unmount 自行 resolve，界面刚挂载就被拆，后续输入全丢（readable listener 清零）。

**做法**：不要把 `waitUntilExit` 当作应用生命周期。退出用**自有 promise + 业务状态机收口**（本仓库：controller.onExit → resolveExit），并把 `exitOnCtrlC: false` 传给 ink，让 Ctrl+C 走 `useInput` → 上层决策（idle 退出/运行打断/确认拒绝），交互语义也更接近 Claude Code。

## 4. useInput 测试要点

- `useInput` 经 `useEffect` 订阅 ink 内部 eventEmitter，测试 `render()` 后要 `settle()`（~50ms）再写按键。
- 输入组件的草稿必须放 `useRef` + forceRender（useReducer 计数）：useState 在快速连击时闭包读到过期值，实测敲出乱序（'ih'）。
- 断言前用正则 `/\u001B\[[0-9;]*m/g` 去 ANSI（反色光标块会污染 toContain）。
- 退格键 ink 解析为 `\u0008`（不是 `\u007F`）。
- 注入 fake stdin 时 `write()` 要同时 emit `'readable'` 和 `'data'` 并支持 `read()` 出队；多键组合（如 `'跑\r'`）必须分次 write，单次 write 多字符会被当成粘贴块整体解析。

## 5. LangGraph 流式事件过滤锚点

**现象**：按 `langgraph_node` 过滤 supervisor 正文无效——包内所有内部 LLM 节点名都叫 `'agent'`（supervisor 与 sub-agent 撞名）。

**做法**：LangGraph 0.2.74 `graph.stream(input, options)` 只有两参，`streamMode`/`subgraphs` 必须合进同一 options 对象（第三参被静默忽略）。开 `subgraphs: true` 后事件是嵌套二元组 `[checkpoint_ns, [message, metadata]]`，用 **`checkpoint_ns` 首段**区分来源：`supervisor:` 开头才是 supervisor 正文，可透传；`runAgent:`/`exploreAgent:` 等是子代理内部，不透传。注意 exploreAgent 基础流程是确定性的、**从不调 LLM**，要子代理 token 得用 runAgent/planAgent 场景。
