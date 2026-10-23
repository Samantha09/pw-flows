# Scout 脚本已知问题与临时修复

> ⚠️ **当前状态：Scout 脚本不稳定，暂无法用于生产环境。**
> 它目前只能稳定抽取左侧菜单结构，无法抽取右侧业务内容区的按钮、表单、表格等元素。在解决内容区抽取问题之前，不建议把 Scout 接入 `init` 或正式流水线；内容级产物请继续使用录制流水线 `pipeline --target <page>` 生成。

## 背景

尝试用 `agent/scout/batch-scout.ts` 对 aisecgw-demo 应用做轻量 DOM 侦察，为 `init` 脚手架生成更饱满的 page entity / config 提供数据。该脚本目前**只能稳定抽到左侧菜单，抽不到业务内容区元素**。

## 已修复问题

### 1. `__name is not defined` 浏览器端报错

- **现象**：`page.evaluate(() => { ... })` 在 `tsx` 下运行时报 `ReferenceError: __name is not defined`。
- **根因**：`tsx`/`esbuild` 注入 `__name` helper 保持函数名，序列化到浏览器后 helper 不存在。
- **修复**：`agent/scout/batch-scout.ts` 改用字符串传入 `page.evaluate`，避免 tsx 转换。

### 2. hash 路由 URL 拼接多一个 `/`

- **现象**：生成 URL 为 `index.html/#/realTimeProtection/riskWarning`，导致页面标题为空、内容未渲染。
- **修复**：通用 runner 中判断 `routePath.startsWith('#')` 时不再加 `/`。

### 3. 未传递 `menuPath`，子菜单项点不到

- **现象**：每个页面只抽到 7 个全局菜单元素。
- **根因**：runner 只传了 `title`/`url`，`clickMenuItemByText` 没展开父菜单，子菜单项不可见，回退到 `page.goto`。
- **修复**：runner 支持 `实时防护>风险告警|#/route` 格式，把菜单路径传给 Scout。

## 仍未解决的问题

- **内容区元素抽不到**：修复菜单路径后，仍然只抽到 7 个菜单元素，右侧业务内容区（按钮、表单、表格）一个都没抽到。
- 已确认页面**没有 iframe**。
- 可能原因：
  1. `waitForContentLoaded` 的内容区选择器（`.ant-layout-content` / `.ant-pro-page-container` / `main` / `[role="main"]`）不匹配实际 DOM。
  2. 内容是异步渲染，2s 兜底等待不够。
  3. `extractDomInfo` 的元素选择器列表没有覆盖该应用内容区里实际出现的标签/class。
- **当前结论**：Scout 仅适合抽菜单结构，不适合直接生成内容级 config / page entity。

## 后续方向

- 接 Scout 进 `init` 前，需要先解决内容区抽取问题。
- 或者把 Scout 定位成「菜单/URL 校验」工具，内容级产物仍由录制流水线 `pipeline --target <page>` 生成。

## 相关文件

- `agent/scout/batch-scout.ts`
- `/tmp/run-scout-generic.ts`（临时测试 runner）
- `/tmp/run-scout.sh`（临时测试脚本）
