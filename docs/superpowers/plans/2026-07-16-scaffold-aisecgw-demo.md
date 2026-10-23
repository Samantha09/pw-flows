# Plan: Agent 自动搭建 demo-apps/aisecgw-demo 项目骨架

## Context

之前的工作集中在「风险告警」单页面的录制与产物生成。用户现在调整策略：先不录制具体页面，让 Agent 只提取简单信息（登录表单、菜单结构），自动搭出 maf 风格的项目基础结构：
- `modules/_shared/` 下通用的 login page entity 和 auth 操作
- `data/` 下按一级菜单生成的 mock 文件
- `config/` 下占位配置
- `routes/` 下主路线 `main.route.ts`（可空，但结构完整）和对应的 `main.spec.ts`

主路线未来负责调用各模块子路线；每个子路线只关注自己的单页面测试。

## Recommended approach

### 1. 新增 Agent 入口：`agent/scaffold-aisecgw-demo.spec.ts`

流程：
1. 读取 `login.env`；
2. `page.goto(env.baseUrl)`，等待登录页加载；
3. 用 `extractDomInfo(page, { rootSelector: 'form' })` 提取登录表单结构；
4. 调用 `performLogin(page, env)` 登录；
5. 用 `extractSitemapFromSessionStorage(page)` 读取完整菜单树（回退到 DOM 抓取）；
6. 调用 `scaffoldAisecgwDemoProject(...)` 写产物。

### 2. 新增纯函数生成器：`agent/utils/project-scaffolder.ts`

提供一组纯字符串生成函数：
- `toKebabCase` / `toCamelCase` / `toPascalCase`
- `groupMenuByTopLevel(links)`：把菜单按一级菜单分组
- `buildLoginPageEntity(dom, baseUrl)`：生成 `modules/_shared/login.page.ts`
- `buildAuthTs(baseUrl)`：生成 `modules/_shared/auth.ts`
- `buildModuleMock(moduleTitle, moduleKey, pages)`：生成 `data/<moduleKey>.mock.ts`
- `buildModuleConfig(moduleTitle, moduleKey, pages)`：生成 `config/<moduleKey>.config.json`
- `buildMainRoute()`：生成 `routes/main.route.ts`
- `buildMainSpec()`：生成 `routes/main.spec.ts`
- `buildMainCleanupRoute()` / `buildMainCleanupSpec()`

生成时不调用 LLM，全部基于规则字符串拼接，保证可预测、可重复。

### 3. 产物结构（直接放在 `demo-apps/aisecgw-demo/` 下）

```
demo-apps/aisecgw-demo/
├── modules/_shared/
│   ├── login.page.ts
│   └── auth.ts
├── data/
│   ├── .gitkeep
│   ├── realtime-protection.mock.ts
│   ├── access-control.mock.ts
│   └── ...（每个一级菜单一个）
├── config/
│   ├── .gitkeep
│   ├── realtime-protection.config.json
│   └── ...
└── routes/
    ├── main.route.ts
    ├── main.spec.ts
    ├── main-cleanup.route.ts
    └── main-cleanup.spec.ts
```

### 4. 关键生成规则

**`modules/_shared/login.page.ts`**
- `class LoginPage`
- getter：loginForm、usernameInput、passwordInput、submitButton、verificationInput
- 选择器优先用提取到的 DOM 信息，否则回退到 `#userName` / `#userPwd` / `button.login-button`

**`modules/_shared/auth.ts`**
- `login(page)`：使用 LoginPage 定位器填写用户名密码，点击登录，等待 `_token`
- `ensureLoggedIn(page)`：检查 sessionStorage 是否有 token，没有则调用 `login`

**`data/<module>.mock.ts`**
- 导出 `const <moduleKey>Menu = { title, key, pages: [...] } as const`
- 导出 `const <moduleKey>Mock = { module, placeholder: '...' }`

**`config/<module>.config.json`**
- `{ module, moduleKey, pages: [{ title, key, menuPath }], placeholder: true }`

**`routes/main.route.ts`**
- `export async function runMainRoute(page: Page)`
- `test.step('登录', ...)` 调用 `login(page)`
- 预留 `test.step('测试前准备', ...)` 和调用子路线的注释/空 step
- 子路线失败采用 fail-soft：截图、记录日志、继续后续步骤

**`routes/main.spec.ts`**
- 使用 `../../../fixtures`
- `test('主路线：登录 → 测试前准备 → 各模块子路线', ...)` 调用 `runMainRoute(page)`

### 5. 新增 `agent/utils/project-scaffolder.spec.ts`

单元测试覆盖：
- 菜单按一级分组
- slug / camelCase / PascalCase 转换
- 生成文件内容包含预期关键字

### 6. 不覆盖已有文件

如果目标文件已存在且不是 `.gitkeep`，生成器跳过并打印提示，避免覆盖人工修改后的文件。

## Critical files

- `agent/scaffold-aisecgw-demo.spec.ts` — 启动入口
- `agent/utils/project-scaffolder.ts` — 纯函数生成器
- `agent/utils/project-scaffolder.spec.ts` — 单元测试
- `agent/nodes/sitemap-explorer.node.ts` — 菜单树提取（复用）
- `agent/utils/login.ts` — 登录（复用）
- `agent/utils/dom-extractor.ts` — DOM 提取（复用）

## Verification

1. `npx tsc --noEmit` 通过；
2. `npx playwright test agent/utils/project-scaffolder.spec.ts --workers=1 --reporter=list` 通过；
3. `npx playwright test agent/scaffold-aisecgw-demo.spec.ts --workers=1 --reporter=list` 运行后生成完整骨架；
4. `npx playwright test demo-apps/aisecgw-demo/routes/main.spec.ts --workers=1 --reporter=list` 能跑通登录 step；
5. 检查 `demo-apps/aisecgw-demo/data/` 下每个一级菜单都有对应的 `.mock.ts`。

## Risks / open questions

- 登录前 DOM 提取可能受重定向影响，回退到整页提取。
- `_menusMap` 不存在时，菜单分组基于 href 或文本推断，可能不准确。
- 生成产物目前是占位数据，后续由录制/ mining 补充真实内容。
