# 本地测试目标站点设计（2026-10-20）

## 1. 背景与目标

pw-flows 的 Agent 链路（探索 → 挖页 → 规划 → 生成 → 跑测 → 自修复）目前依赖内网 aisecgw 环境，联调成本高、数据不可控。本方案在仓库内新增一个**本地可启动、带登录、贴近 aisecgw 前端约定**的轻量测试站点，专门用于验证 Agent 能力。

目标：

- 一条命令本地启动，无需数据库、无需额外后端进程。
- 覆盖 Agent 需要处理的核心交互：登录、左侧菜单、表格、搜索、抽屉表单、下拉、开关、Tabs、删除确认。
- 与 `agent/utils/login.ts`、`agent/nodes/sitemap-explorer.node.ts`、`agent/tools/page-catalog.ts` 的现有假设兼容，**不修改 agent/ 运行时逻辑**。
- 数据可重置，测试可重复执行。

## 2. 非目标

- 不复刻 aisecgw 的业务全量功能，只保留能驱动 Agent 的最小页面集合。
- 不接入真实后端、数据库或外部服务。
- 不做权限体系、多租户、验证码（登录只校验账号密码）。
- 不追求视觉还原，只保证 DOM 结构与 antd 类名可用。
- 不自动提交 Agent 生成的代码。

## 3. 关键兼容约束

这些是 Agent 现有代码的硬假设，站点必须满足：

| 约束 | 来源 | 站点实现 |
|---|---|---|
| 登录表单 `#userName` / `#userPwd` / `button.login-button` | `agent/utils/login.ts` | 登录页使用相同 id/class |
| 登录成功写 `sessionStorage._token` | `agent/utils/login.ts:55` | 登录成功后立即写入 |
| 登录后 URL 不含 `/login` | `agent/utils/login.ts:88` | 成功后跳到 `#/dashboard` |
| `sessionStorage._menusMap` 提供菜单 | `agent/nodes/sitemap-explorer.node.ts:77` | 登录成功写入菜单映射 |
| hash 路由 `#/<key>` | sitemap-explorer 拼接规则 | 使用 `HashRouter` |
| antd 类名（`.ant-layout-sider`、`.ant-menu`、`.ant-table`、`.ant-drawer`、`.ant-tabs`、`.ant-form-item`） | `agent/config/agent-config.ts` 默认值 | 使用真实 antd 5 组件 |
| 页面标题 `.t-sec-title-bar`、内容区 `main.t-content` | 现有 page entity 惯例 | 布局层统一提供 |

`_menusMap` 结构（与 sitemap-explorer 的 `StoredMenuEntry` 对齐）：

```json
{
  "dashboard": {
    "menuName": "概览",
    "parentMenuNames": [],
    "parentMenus": [],
    "viewable": true,
    "operable": true
  },
  "user-management": {
    "menuName": "用户管理",
    "parentMenuNames": ["系统设置"],
    "parentMenus": ["system"],
    "viewable": true,
    "operable": true
  },
  "strategy-template": {
    "menuName": "策略模板",
    "parentMenuNames": ["业务配置"],
    "parentMenus": ["business"],
    "viewable": true,
    "operable": true
  },
  "risk-warning": {
    "menuName": "风险告警",
    "parentMenuNames": ["实时防护"],
    "parentMenus": ["protection"],
    "viewable": true,
    "operable": true
  }
}
```

## 4. 技术选型

| 项 | 选择 | 理由 |
|---|---|---|
| 构建 | Vite 7 + TypeScript | 启动快、零配置、支持中间件插件 |
| UI | React 18 + antd 5.29 | 与目标产品 DOM/类名一致，React 18 已在本仓库使用 |
| 路由 | react-router-dom `HashRouter` | 与 `#/<key>` 约定一致 |
| API | Vite 插件中间件 `/api/*` + 进程内存存储 | 单进程启动，无需额外后端；dev/preview 共用 |
| 端口 | 默认 `5173`，`PORT` 可覆盖 | 与 Vite 默认一致 |

不引入 express/json-server 等额外服务依赖。

## 5. 页面与交互

### 5.1 登录页 `#/login`

- 用户名、密码、登录按钮；类名/ID 见第 3 节。
- 内置账号：
  - `admin` / `admin123`（管理员）
  - `operator` / `operator123`（操作员）
- 失败提示：「用户名或密码错误」。
- 成功后写入 `_token`、`_menusMap`、`_userName`，跳转 `#/dashboard`。
- 未登录访问任意页面重定向到 `#/login`。

### 5.2 概览 `#/dashboard`

- 4 个统计卡片：用户数、策略数、未处理告警、已忽略告警。
- 一张最近告警表格（只读），用于验证表格与文本提取。

### 5.3 系统设置 → 用户管理 `#/user-management`

- 搜索框：按用户名模糊过滤。
- 表格列：用户名、角色、状态、创建时间、操作。
- 「新建用户」打开 `Drawer` 表单：用户名（必填）、角色（`Select`：管理员/操作员/只读）、状态（`Switch`）、描述（`TextArea`）。
- 「编辑」复用同一抽屉并回填。
- 「删除」使用 `Popconfirm` 二次确认。
- 校验：用户名必填、不可重复。

### 5.4 业务配置 → 策略模板 `#/strategy-template`

- 搜索框：按模板名称过滤。
- 表格列：模板名称、风险等级、启用状态、更新时间、操作。
- 「新建模板」抽屉表单：模板名称（必填）、风险等级（`Select`：高/中/低）、启用（`Switch`）、描述（`TextArea`）。
- 支持编辑、删除。

### 5.5 实时防护 → 风险告警 `#/risk-warning`

- `Tabs`：异常行为告警（默认）/ 告警列表 / 忽略记录。
- 表格列：告警名称、风险等级、大模型应用、风险主体、发生时间、操作。
- 行操作「忽略」：从当前 tab 移除并进入「忽略记录」；「忽略记录」中的行可「恢复」。
- 搜索框按告警名称过滤。
- 用于验证 Tabs 切换、跨 tab 状态与行内操作。

## 6. API 设计

统一响应：

```json
{ "status": 0, "data": ... }
{ "status": 1, "message": "错误说明" }
```

除 `POST /api/login` 外，均要求请求头 `Authorization: <token>` 或 `token: <token>`；缺失/失效返回 HTTP 401。

| 方法 | 路径 | 输入 | 输出 |
|---|---|---|---|
| POST | `/api/login` | `{username,password}` | `{token}` |
| POST | `/api/logout` | - | `null` |
| GET | `/api/users?keyword=` | - | `User[]` |
| POST | `/api/users` | `{username,role,enabled,description}` | `User` |
| PUT | `/api/users/:id` | 同 POST | `User` |
| DELETE | `/api/users/:id` | - | `null` |
| GET | `/api/strategies?keyword=` | - | `Strategy[]` |
| POST | `/api/strategies` | `{name,riskLevel,enabled,description}` | `Strategy` |
| PUT | `/api/strategies/:id` | 同 POST | `Strategy` |
| DELETE | `/api/strategies/:id` | - | `null` |
| GET | `/api/alerts?tab=abnormal\|list\|ignored&keyword=` | - | `Alert[]` |
| POST | `/api/alerts/:id/ignore` | - | `Alert` |
| POST | `/api/alerts/:id/restore` | - | `Alert` |
| POST | `/api/reset` | - | `null` |

内存种子数据：

- 用户：admin（管理员/启用）、operator（操作员/启用）、guest（只读/停用）。
- 策略：高风险行为拦截、弱口令检测、异地登录检测。
- 告警：6 条，覆盖三种风险等级与不同应用名。

错误处理：

- 400：参数校验失败（必填缺失、非法枚举）。
- 401：token 缺失或失效。
- 404：资源不存在。
- 409：用户名重复。
- 前端收到 401 清除 `_token` 并跳转登录页。

## 7. 文件结构

```text
demo-apps/local-target-site/
├── package.json              # 独立依赖与脚本：dev / build / preview / typecheck
├── tsconfig.json             # 站点自己的严格模式配置
├── vite.config.mjs           # Vite + /api 中间件（dev/preview）
├── index.html
├── README.md                 # 启动方式、账号、与 Agent 联调说明
├── server/
│   ├── store.mjs             # 内存数据与种子
│   └── api.mjs               # REST 路由处理
└── src/
    ├── main.tsx
    ├── App.tsx               # HashRouter + 登录守卫
    ├── api.ts                # fetch 封装与 401 处理
    ├── session.ts            # _token / _menusMap 读写
    ├── layout/AppLayout.tsx  # Sider 菜单 + 标题栏 + 内容区
    └── pages/
        ├── LoginPage.tsx
        ├── DashboardPage.tsx
        ├── UserManagementPage.tsx
        ├── StrategyTemplatePage.tsx
        └── RiskWarningPage.tsx
```

另外新增：

```text
login.local-target.env      # BASE_URL=http://127.0.0.1:5173 等
```

根 `tsconfig.json` 的 `exclude` 增加 `demo-apps/local-target-site`，避免站点自己的 `.ts` 被根配置以 `Node16` 模块规则检查；站点内单独 `npm run typecheck`。

## 8. 启动方式

```bash
cd demo-apps/local-target-site
npm install
npm run dev            # http://127.0.0.1:5173
```

`login.local-target.env`：

```bash
BASE_URL=http://127.0.0.1:5173
LOGIN_USERNAME=admin
LOGIN_PASSWORD=admin123
IGNORE_HTTPS_ERRORS=0
```

## 9. 测试策略

1. **站点自测**
   - `npm run typecheck`（站点 tsconfig）
   - `npm run build`（Vite 生产构建）
   - 手动冒烟：登录成功/失败、4 个菜单可达、三个业务页 CRUD、Tabs 切换、忽略/恢复、刷新后登录态保持。
   - 直接调用 API 校验增删改查与 401。
2. **Agent 联调（人工触发，不放进自动化）**
   - `npx tsx agent/cli.ts record --env-file login.local-target.env`：验证登录与 sitemap 抽取。
   - `npx tsx agent/cli.ts run --env-file login.local-target.env --goal "在用户管理中创建并删除一个用户"`：验证完整生成链路（需要 agent.env 中的 LLM 配置）。
3. **回归**
   - 根目录 `npx tsc --noEmit` 不受影响。

## 10. 验收标准

- `npm run dev` 可在本地 5173 启动，页面可访问。
- 使用 `admin/admin123` 登录成功，`sessionStorage._token` 与 `_menusMap` 均存在，URL 为 `#/dashboard`。
- 错误密码提示「用户名或密码错误」，不写入 token。
- 侧边栏 4 个菜单可点击切换，内容区标题栏显示对应页面名。
- 用户管理、策略模板的增/改/删/搜索均可用，刷新后数据仍在（服务端内存）。
- 风险告警三个 tab 可切换，忽略/恢复操作正确移动数据。
- Agent 的 `performLogin` 能识别并提交本站点登录表单，不再出现 `_token` 超时。
- 根目录 `npx tsc --noEmit` 通过。

## 11. 回滚方案

- 删除 `demo-apps/local-target-site/` 与 `login.local-target.env`。
- 撤销根 `tsconfig.json` 中新增的 `exclude` 项。
- 不修改 `agent/`、`maf/`、现有 demo 与测试代码，回滚无连带影响。
