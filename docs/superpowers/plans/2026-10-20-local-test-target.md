# 本地测试目标站点实施计划（2026-10-20）

对应设计：`docs/superpowers/specs/2026-10-20-local-test-target-design.md`

## 目标

在 `demo-apps/local-target-site/` 交付一个本地可启动、带登录的 antd 测试站点，并补齐 `login.local-target.env` 与联调说明。

## 范围

- 新增独立前端子项目（React 18 + antd 5 + Vite）。
- 新增 Vite 中间件形式的进程内 REST API。
- 新增 5 个页面：登录、概览、用户管理、策略模板、风险告警。
- 根 `tsconfig.json` 增加一行 exclude。
- 不改动 `agent/`、`maf/`、现有 demo 与测试代码。

## 文件结构

```text
demo-apps/local-target-site/
├── package.json
├── tsconfig.json
├── vite.config.mjs
├── index.html
├── README.md
├── server/{store.mjs,api.mjs}
└── src/
    ├── main.tsx
    ├── App.tsx
    ├── api.ts
    ├── session.ts
    ├── layout/AppLayout.tsx
    └── pages/{LoginPage,DashboardPage,UserManagementPage,StrategyTemplatePage,RiskWarningPage}.tsx
login.local-target.env
```

## 任务分解

### 1. 脚手架与依赖

- 创建 `demo-apps/local-target-site/package.json`：
  - 依赖：`react@18`、`react-dom@18`、`antd@5`、`react-router-dom@7`
  - 开发依赖：`vite`、`@vitejs/plugin-react`、`typescript`、`@types/react`、`@types/react-dom`
  - 脚本：`dev`、`build`、`preview`、`typecheck`
- 创建站点 `tsconfig.json`（strict、`jsx: react-jsx`、`moduleResolution: Bundler`）。
- 创建 `index.html`。
- `npm install`。

### 2. 内存 API

- `server/store.mjs`：用户/策略/告警种子数据，token 集合，CRUD 与 reset 函数。
- `server/api.mjs`：解析 JSON body、鉴权、路由分发、统一响应格式。
- `vite.config.mjs`：以 Vite 插件 `configureServer` / `configurePreviewServer` 挂载 `/api`。

### 3. 登录态与菜单元数据

- `src/session.ts`：`setSession`（写 `_token`/`_menusMap`/`_userName`）、`clearSession`、`getToken`。
- `src/api.ts`：自动附带 token；401 时清 session 并跳 `#/login`。
- `src/App.tsx`：`HashRouter` + 受保护路由；无 token 访问业务路由重定向登录页。

### 4. 布局与菜单

- `src/layout/AppLayout.tsx`：`Layout.Sider` + `Menu`（含「系统设置 / 业务配置 / 实时防护」子菜单）、顶栏退出登录、`main.t-content` 内 `.t-sec-title-bar` 标题栏。
- 菜单项使用 `Link`，保证存在 `a[href]` 作为 sitemap 回退。

### 5. 页面实现

- `LoginPage.tsx`：`#userName`、`#userPwd`、`button.login-button`；失败提示；成功后写 session 并跳转。
- `DashboardPage.tsx`：统计卡片 + 最近告警表。
- `UserManagementPage.tsx`：搜索、表格、新建/编辑抽屉、开关、删除确认。
- `StrategyTemplatePage.tsx`：搜索、表格、新建/编辑抽屉、下拉、开关、删除确认。
- `RiskWarningPage.tsx`：三个 Tab、搜索、行内忽略/恢复。

### 6. 环境文件与文档

- 新增 `login.local-target.env`（`BASE_URL=http://127.0.0.1:5173`，`admin/admin123`）。
- 新增站点 `README.md`：启动命令、账号、页面清单、与 Agent 联调命令。
- 根 `tsconfig.json` 的 `exclude` 增加 `demo-apps/local-target-site`。

### 7. 验证

- `cd demo-apps/local-target-site && npm run typecheck && npm run build`。
- 启动 `npm run dev`，手动/Playwright 冒烟：
  - 登录成功/失败；
  - `_token`、`_menusMap` 写入；
  - 4 个菜单可达；
  - 用户/策略 CRUD；
  - 告警 Tab 与忽略/恢复。
- 根目录 `npx tsc --noEmit`。
- 人工验证 Agent 登录（`npx tsx agent/cli.ts record --env-file login.local-target.env`）。

## 验收标准

与设计文档第 10 节一致。

## 回滚方案

- 删除 `demo-apps/local-target-site/`、`login.local-target.env`。
- 撤销根 `tsconfig.json` 的 exclude 新增项。
- 其余代码无改动，无需额外回滚。
