# pre-test 多应用改造与主路线报告生成 Implementation Plan

> **For agentic workers:** REQUIRED SUB-_SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让测试前准备路线按模块需求确保多个 LLM 应用/策略模板存在并重建，各子路线按应用名解耦获取代理地址，主路线跑完后由 Playwright reporter 生成报告。

**Architecture:** 在 `pre-test-setup.route.ts` 中把「单应用 + 单模板」扩展为「应用注册表 + 模板注册表」；`prepared-state.ts` 提供按应用名查代理 URL 的 helper；各子路线 config/代码把 `PREPARED_APP_NAME` / `PREPARED_TEMPLATE_NAME` 替换为注册表中对应名称；保留 `llm-application.config.json` 作为唯一地址来源。

**Tech Stack:** TypeScript, Playwright, 仓库既有 `app.ops.ts`、`strategy-template.ops.ts`、`traffic.ops.ts`、自定义 `reporting/reporter.ts`。

## Global Constraints

- 提示词/注释/提交信息使用中文；变量/函数/类名使用英文 TypeScript 惯例。
- 不自动 `git commit`，改动经用户 review 后由用户决定提交。
- 新增/修改代码后运行 `npx tsc --noEmit`。
- 主路线子步骤失败继续执行，登录和准备失败中止主流程。
- 测试路线按 `prepare → 发流量 → restore → 批量后置断言` 编排。

---

## Task 1: 定义「应用/模板注册表」与查询 helper

**Files:**
- Modify: `demo-apps/aisecgw-demo/routes/pre-test/prepared-state.ts`
- Modify: `demo-apps/aisecgw-demo/config/business-setting/llm-application.config.json`

**Interfaces:**
- Consumes: `LLMAppResource` / `LLMAppTemplateResource` from `llm-application.config.ts`。
- Produces:
  - `interface PreparedApp { name: string; proxyBaseUrl: string; templateName: string; }`
  - `const PREPARED_APPS: PreparedApp[]`
  - `export function getPreparedApp(name: string): PreparedApp`
  - `export function getPreparedProxyBaseUrl(appName?: string): string`
  - `export const PREPARED_TEMPLATE_NAME = 'auto_strategy_template'`（保留旧常量兼容，内部改指向新主模板）。

- [ ] **Step 1: 在 `llm-application.config.json` 增加 `purpose` 注释**

为每个 app 增加 `_purpose` 字段（不影响 UI，仅 config 文档）：
- `auto_LLM_server_real`: 用于需要真实 Dify 会话的模块（账号安全、主体分析、API合规等）。
- `auto_LLM_server_test_page`: 用于访问控制、数据安全等走代理测试页/访问速率测试的模块。

- [ ] **Step 2: 重写 `prepared-state.ts`**

```ts
import { loadLLMAppResourceConfig, getLLMAppProxyBaseUrl } from '../../modules/application/llm-application.config';

export const PREPARED_TEMPLATE_NAME = 'auto_strategy_template';
export const PREPARED_TEMPLATE_DESC = 'auto_strategy_template（测试前准备路线重建）';

const FIXED_RUN_ID = 'aisecgw4';

export function getPreparedRunId(): string { return FIXED_RUN_ID; }

const appRegistry = loadLLMAppResourceConfig().data.apps.map((app) => ({
    name: app.name,
    proxyBaseUrl: getLLMAppProxyBaseUrl(app),
    templateName: app.templateName,
}));

export function getPreparedApp(appName: string) {
    const app = appRegistry.find((a) => a.name === appName);
    if (!app) throw new Error(`未在 llm-application.config.json 中声明应用「${appName}」`);
    return app;
}

export function getPreparedProxyBaseUrl(appName?: string): string {
    if (appName) return getPreparedApp(appName).proxyBaseUrl;
    // 默认返回第一个应用的代理地址，兼容旧调用方
    return appRegistry[0]?.proxyBaseUrl ?? '';
}

export const PREPARED_APP_NAME = appRegistry[0]?.name ?? '';
```

- [ ] **Step 3: tsc 检查**

Run: `npx tsc --noEmit`
Expected: PASS

- [ ] **Step 4: Commit 占位（可选）**

暂不入库，待整体验证后统一提交。

---

## Task 2: pre-test 路线支持多应用、策略模板重建

**Files:**
- Modify: `demo-apps/aisecgw-demo/routes/pre-test/pre-test-setup.route.ts`
- Modify: `demo-apps/aisecgw-demo/routes/pre-test/pre-test-setup-cleanup.route.ts`

**Interfaces:**
- Consumes: `PREPARED_TEMPLATE_NAME`、`PREPARED_APP_NAME`、应用注册表、`ensureAppWithForm`、`addTemplate(..., { recreate: true })`、`discoverAppInterfaces`。
- Produces: `runPreTestSetupRoute` 保证所有声明应用存在、所有策略模板重建并启用、所有应用接口已发现。

- [ ] **Step 1: 改造模板准备步骤为「删除后重建」**

```ts
await test.step(`重建策略模板「${PREPARED_TEMPLATE_NAME}」`, async () => {
    await runStep(`重建策略模板`, async () => {
        await addTemplate(page, PREPARED_TEMPLATE_NAME, PREPARED_TEMPLATE_DESC, { recreate: true });
        await searchTemplateByName(page, PREPARED_TEMPLATE_NAME);
        await expectTemplateRowExists(page, PREPARED_TEMPLATE_NAME);
    });
});
```

- [ ] **Step 2: 多应用 ensure 循环**

替换原先只处理 `PREPARED_APP_NAME` 的硬编码块：

```ts
const requiredApps = loadLLMAppResourceConfig().data.apps;
for (const app of requiredApps) {
    await test.step(`确保应用「${app.name}」存在并绑定模板「${app.templateName}」`, async () => {
        await runStep(`确保应用${app.name}`, async () => {
            await ensureAppWithForm(page, toAddAppForm(app), { strategyTemplateName: app.templateName });
            expect(await appCardExists(page, app.name), `应用「${app.name}」应存在`).toBe(true);
            if (app.protectionEnabled) {
                await setAppProtectionEnabled(page, app.name, true);
            }
        });
    });
}
```

- [ ] **Step 3: 多应用接口发现**

```ts
for (const app of requiredApps) {
    await test.step(`自动发现应用「${app.name}」的接口`, async () => {
        await runStep(`发现接口${app.name}`, async () => await discoverAppInterfaces(page, app.name));
    });
}
```

- [ ] **Step 4: 收尾路线遍历关闭所有应用防护与模板**

```ts
import { loadLLMAppResourceConfig } from '../../modules/application/llm-application.config';

export async function runPreTestSetupCleanupRoute(page: Page): Promise<void> {
    await test.step('登录', async () => { await login(page); });

    const requiredApps = loadLLMAppResourceConfig().data.apps;
    for (const app of requiredApps) {
        await test.step(`关闭应用「${app.name}」防护`, async () => {
            if (await appCardExists(page, app.name)) {
                await setAppProtectionEnabled(page, app.name, false);
            }
        });
    }

    await test.step(`关闭策略模板「${PREPARED_TEMPLATE_NAME}」`, async () => {
        await gotoTemplateList(page);
        await searchTemplateByName(page, PREPARED_TEMPLATE_NAME);
        if (await templateHasRow(page, PREPARED_TEMPLATE_NAME)) {
            await setTemplateEnabled(page, PREPARED_TEMPLATE_NAME, false);
        }
    });
}
```

- [ ] **Step 5: tsc 检查**

Run: `npx tsc --noEmit`
Expected: PASS

---

## Task 3: 子路线按应用名解耦

**Files:**
- Modify: `demo-apps/aisecgw-demo/routes/access-control/basic-access-control.route.ts`
- Modify: `demo-apps/aisecgw-demo/routes/access-control/network-traffic.route.ts`
- Modify: `demo-apps/aisecgw-demo/routes/protection-setting/inner-api-compliance-testing.route.ts`
- Modify: `demo-apps/aisecgw-demo/config/access-control/basic-access-control.config.json`
- Modify: `demo-apps/aisecgw-demo/config/access-control/network-traffic.config.json`
- Modify: `demo-apps/aisecgw-demo/config/protection-setting/inner-api-compliance-testing.config.json`

**Interfaces:**
- Consumes: `getPreparedApp(name)` / `getPreparedProxyBaseUrl(name)` from `prepared-state.ts`。
- Produces: 各子路线 config 增加 `appName` / `templateName` 字段，route 从 config 读取并解析代理 URL。

- [ ] **Step 1: basic-access-control route 参数化**

在 `basic-access-control.config.json` 增加：
```json
"data": {
    "templateName": "auto_strategy_template",
    "appName": "auto_LLM_server_test_page",
    ...
}
```

Route 中：
```ts
const appName = CONFIG.data.appName;
const proxyBaseUrl = getPreparedProxyBaseUrl(appName);
```

- [ ] **Step 2: network-traffic route 改从注册表解析代理 URL**

Route 中不再直接 `getPreparedProxyBaseUrl()`（无参），改为：
```ts
const proxyBaseUrl = getPreparedProxyBaseUrl(CONFIG.data.appName);
```

Config 中 `appName` 保持 `"auto_LLM_server_test_page"`。

- [ ] **Step 3: inner-api-compliance-testing route 增加 config 字段**

在 `inner-api-compliance-testing.config.json` 增加：
```json
"data": {
    "templateName": "auto_strategy_template",
    "appName": "auto_LLM_server_real",
    ...
}
```

Route 中读取 config 的 `templateName` / `appName`，代理 URL 使用 `getPreparedProxyBaseUrl(appName)`。

- [ ] **Step 4: tsc 检查**

Run: `npx tsc --noEmit`
Expected: PASS

---

## Task 4: 主路线报告生成确认

**Files:**
- Read-only: `playwright.config.ts`、`reporting/reporter.ts`
- Modify（如需要）: `demo-apps/aisecgw-demo/routes/main.route.ts` 增加报告路径日志

**Interfaces:**
- 主路线无需新增接口；依赖 Playwright reporter 配置。

- [ ] **Step 1: 确认 reporter 配置**

`playwright.config.ts` 已包含：
```ts
reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'report' }],
    ['./reporting/reporter.ts'],
],
```

- [ ] **Step 2: 主路线结束后打印报告路径**

在 `runMainRoute` 末尾增加：
```ts
console.log(`[main] 报告已生成：reporting/output/index.html`);
```

- [ ] **Step 3: 清理旧报告产物（可选）**

如果旧报告影响判断，可在 `main.spec.ts` 的 `test.beforeAll` 中清空 `reporting/output`（保留目录结构）。本次改造先不引入删除逻辑，避免误删 bug 附件。

---

## Task 5: 验证

- [ ] **Step 1: 类型检查**

Run: `npx tsc --noEmit`
Expected: PASS

- [ ] **Step 2: pre-test 单跑**

Run:
```bash
npx playwright test demo-apps/aisecgw-demo/routes/pre-test/pre-test-setup.spec.ts --workers=1 --headed
```
Expected: 策略模板重建成功；`auto_LLM_server_real` 与 `auto_LLM_server_test_page` 均存在且开启防护；`config/app-interfaces.json` 出现两个应用分组。

- [ ] **Step 3: access-control 子路线单跑**

Run:
```bash
npx playwright test demo-apps/aisecgw-demo/routes/access-control/access-control.spec.ts --workers=1 --headed
```
Expected: PASS，流量从 `auto_LLM_server_test_page` 代理发出。

- [ ] **Step 4: 主路线整跑（不加 --reporter=list）**

Run:
```bash
npx playwright test demo-apps/aisecgw-demo/routes/main.spec.ts --workers=1
```
Expected: 完成所有子路线；`reporting/output/index.html` 与 `reporting/output/report-data.json` 更新。

---

## 风险与回滚

| 风险 | 缓解 |
|---|---|
| 切换应用后访问控制流量页不再可用 | `auto_LLM_server_test_page` 与旧 prepared 应用同源站 `172.16.39.30:8080`，应同样提供 `/access-rate-test/`；如失败可保留 prepared 应用作为第三个应用。 |
| 多应用接口发现覆盖旧 `app-interfaces.json` | `discoverAppInterfaces` 已实现按应用名分组写入，验证时检查分组完整性。 |
| 子路线硬编码 `PREPARED_APP_NAME` 未改全 | tsc + 整跑主路线会暴露。 |
| 策略模板重建导致绑定丢失 | 重建后重新绑定所有应用。 |
| 报告 reporter 未生效 | `playwright.config.ts` 已配置；如未生成检查 `reporting/reporter.ts` 是否抛出。 |

回滚：恢复 `prepared-state.ts` 单应用常量；在 `pre-test-setup.route.ts` 中恢复单应用逻辑；子路线恢复旧 `PREPARED_APP_NAME` 引用。
