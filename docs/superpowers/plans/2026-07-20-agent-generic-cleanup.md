# 清理 agent 目录中的 aisecgw/maf 业务硬编码

## 背景

`agent/` 目录作为通用引擎，目前存在多处针对 aisecgw-demo 和 maf 主应用的硬编码：

- `agent/nodes/route-coder.node.ts` 直接 import `maf/modules/...` 下的业务 ops。
- `agent/tools/page-catalog.ts` 手动维护 aisecgw 的 page entity 列表。
- `agent/utils/dom-extractor.ts`、`menu.ts`、`scan-ops-rule-engine.ts`、`scout/batch-scout.ts` 写死 `.t-left-sider`、`.page-risk-warning`、`.realtime-search-left` 等 aisecgw 自定义 CSS 类。
- `agent/cli.ts`、`agent/recorder/target-config.ts` 默认输出目录为 `demo-apps/aisecgw-demo`。
- `agent/utils/project-scaffolder.ts` 导出函数名为 `scaffoldAisecgwDemoProject`。
- Prompt 示例使用 aisecgw 的菜单名、Tab 文本和页面容器类。

这些问题导致 `agent/` 无法直接复用到其他 Ant Design Pro 项目。

## 目标

- 将 `agent/` 改造成与具体业务无关的通用引擎。
- 所有业务相关配置（页面目录、ops 目录、CSS 类名、demo 根目录）外置到 `agent.config.json`。
- `agent.config.json` 必须由 agent 自己生成，不能手写。
- 保持 aisecgw-demo 的现有能力不变，通过生成的配置覆盖默认值。
- 不破坏现有 `main-demo` 路线的执行结果。

## 范围

### 本次改造

- 新增通用配置模块 `agent/config/agent-config.ts`（接口定义 + 加载器 + 生成器）。
- 新增配置生成逻辑：扫描 demoRoot 下的 `.page.ts`、`.ops.ts`、`_shared/auth.ts` 自动生成 `pageCatalog` 和 `opsCatalog`；CSS 选择器使用通用 Ant Design 模板，支持可选的 DOM 观察进一步细化。
- 改造以下消费者，从配置读取业务信息：
  - `agent/utils/dom-extractor.ts`
  - `agent/utils/menu.ts`
  - `agent/utils/scan-ops-rule-engine.ts`
  - `agent/scout/batch-scout.ts`
  - `agent/tools/page-catalog.ts`
  - `agent/nodes/route-coder.node.ts`
- 修改默认 demo 根目录/脚手架命名，去掉 aisecgw 字样。
- 修改 Prompt 示例为通用 Ant Design 示例。
- `scaffoldDemoProject` 初始化 demo 项目时自动生成 `agent.config.json`。
- 补充配置加载器与生成器单元测试，更新现有单测以使用配置或通用测试数据。

### 不改造

- `demo-apps/aisecgw-demo/` 下的生成文件（如 `risk-warning.page.ts`）保持现状。
- `maf/` 主应用目录结构不动，仅通过根级生成的 `agent.config.json` 让 agent 引用。

## 文件结构

```
agent/
  config/
    agent-config.ts          # AgentConfig 接口、loadAgentConfig、generateAgentConfig
    agent-config.spec.ts     # 配置加载与生成单元测试
  utils/
    dom-extractor.ts         # 从配置读取选择器/类名
    menu.ts                  # 从配置读取菜单 fallback 选择器
    scan-ops-rule-engine.ts  # 从配置读取标题栏/搜索框类名
    project-scaffolder.ts    # scaffoldDemoProject（重命名），生成 agent.config.json
  scout/
    batch-scout.ts           # 从配置读取选择器
  tools/
    page-catalog.ts          # 从配置读取页面目录
  nodes/
    route-coder.node.ts      # 从配置读取 ops 目录，动态生成 import
  cli.ts                     # init 命令默认目录改为通用；新增 generate-config 子命令（可选）
  recorder/
    target-config.ts         # demoRoot 默认值改为通用或要求显式配置
    scan-ops.spec.ts         # 使用 target-config 或环境变量，不再硬编码路径
  scaffold-demo.spec.ts      # 由 scaffold-aisecgw-demo.spec.ts 重命名/改写
demo-apps/aisecgw-demo/
  agent.config.json          # 由 scaffoldDemoProject 自动生成
agent.config.json            # 仓库根级示例/生成配置（可选）
```

## 任务分解

1. 设计并落地 `agent/config/agent-config.ts`：接口、加载器、生成器。
2. 实现 `generateAgentConfig(demoRoot)`：
   - 扫描 `demoRoot/modules/**/*.page.ts` 生成 `pageCatalog`。
   - 扫描 `demoRoot/modules/**/*.ops.ts` 与 `_shared/auth.ts` 生成 `opsCatalog`。
   - 输出通用 Ant Design 默认选择器。
3. 让 `dom-extractor.ts`、`menu.ts`、`scan-ops-rule-engine.ts`、`batch-scout.ts` 读取配置。
4. 让 `page-catalog.ts`、`route-coder.node.ts` 从配置读取业务目录。
5. 修改 CLI、target-config、scan-ops.spec 中的默认 demo 根目录，移除 aisecgw 默认值。
6. 重命名 `scaffoldAisecgwDemoProject` 及相关 spec 文件；初始化时调用 `generateAgentConfig`。
7. 重写 Prompt 示例为通用 Ant Design 示例。
8. 更新单测，补充配置加载器与生成器测试。
9. 跑 `npx tsc --noEmit` 与 agent 单测。
10. 验证 `main-demo.spec.ts` 仍通过。

## 验收标准

1. `agent/` 源码（不含 spec/fixture）中不再出现 `aisecgw`、`maf/modules`、业务自定义 CSS 类名（`.t-left-sider`、`.page-risk-warning` 等）的硬编码。
2. 运行 `npx tsx agent/cli.ts init --demo-root demo-apps/aisecgw-demo` 后，`demo-apps/aisecgw-demo/agent.config.json` 自动生成且内容正确。
3. 通过 `AGENT_CONFIG_PATH=demo-apps/aisecgw-demo/agent.config.json` 运行 scan-ops 与 main-demo，结果与改造前一致。
4. `npx tsc --noEmit` 无错误。
5. agent 相关单测全部通过。
6. 新增 `agent/config/agent-config.spec.ts` 并全部通过。

## 风险与回滚

- 改动面较大，容易遗漏消费者。每改一个模块需同步更新对应单测。
- 默认行为会变化：原先不配置就能跑 aisecgw-demo，改造后需要先执行 `init` 或 `generate-config` 生成配置。
- 配置生成依赖文件扫描和简单正则解析，复杂导出语法可能识别不全；后续可换 TS Compiler API。
- 回滚方式：
  ```bash
  git revert <本次提交>
  ```
  或从备份分支恢复。

## 涉及文档

- `docs/superpowers/specs/2026-07-20-agent-generic-cleanup.md`
