# pre-test 多应用改造与主路线报告生成 Design Spec

## 背景

当前 `pre-test-setup.route.ts` 只为「AI安全网关自动化测试应用」单一应用做准备，并依赖 `prepared-state.ts` 中的 `PREPARED_APP_NAME` / `getPreparedProxyBaseUrl()` 单例。随着子路线增多，不同模块需要不同目标应用：

- 访问控制（基础访问控制、流量控制）依赖代理测试页 `/access-rate-test/`、`/attack-api/rate` 等。
- 账号安全、主体分析、API合规需要真实 Dify 会话上下文。
- 数据脱敏/数据泄露需要 Dify 仿真对话页。

`llm-application.config.json` 已声明 `auto_LLM_server_real` 与 `auto_LLM_server_test_page` 两个应用，但 pre-test 未对它们执行接口发现，部分子路线仍硬编码旧应用名/模板名。

## 目标

1. 测试前准备路线按模块需求确保多个应用存在；若应用不存在则创建。
2. 测试开始前删除遗留的策略模板并重建，避免历史规则/绑定干扰。
3. 各子路线按「应用名」从统一注册表解析代理 URL，不再直接依赖 `PREPARED_APP_NAME`。
4. 主路线跑完后，由现有 Playwright 自定义 reporter 生成报告。

## 范围

| 优先级 | 内容 |
|---|---|
| P0 | 扩展 `prepared-state.ts`：应用注册表 + 按名查代理 URL。 |
| P0 | 改造 `pre-test-setup.route.ts`：模板重建、多应用 ensure、多应用接口发现。 |
| P0 | 改造 `pre-test-setup-cleanup.route.ts`：关闭所有应用防护与模板。 |
| P1 | 改造 `access-control` / `inner-api-compliance-testing` 子路线：从 config 读取应用名并解析代理 URL。 |
| P1 | 更新对应 config JSON，明确 `appName` / `templateName`。 |
| P2 | 在 `main.route.ts` 末尾增加报告路径日志。 |

## 关键设计

### 1. 应用注册表

唯一来源：`config/business-setting/llm-application.config.json`。

`prepared-state.ts` 加载该配置，生成：

```ts
interface PreparedApp {
    name: string;
    proxyBaseUrl: string;
    templateName: string;
}

export function getPreparedApp(appName: string): PreparedApp;
export function getPreparedProxyBaseUrl(appName?: string): string;
```

无参 `getPreparedProxyBaseUrl()` 保留兼容旧调用方，默认返回注册表第一个应用代理地址。

### 2. 策略模板重建

`pre-test-setup.route.ts` 第一步调用：

```ts
await addTemplate(page, PREPARED_TEMPLATE_NAME, PREPARED_TEMPLATE_DESC, { recreate: true });
```

`addTemplate` 的 `recreate: true` 会先删除同名模板再重建，保证无历史规则残留。

### 3. 多应用 ensure

遍历 `loadLLMAppResourceConfig().data.apps`：

1. `ensureAppWithForm(page, toAddAppForm(app), { strategyTemplateName: app.templateName })`：应用不存在则创建，存在则复用。
2. `appCardExists` 断言存在。
3. 若 `protectionEnabled` 为 true，开启应用防护。

### 4. 多应用接口发现

对每个应用调用 `discoverAppInterfaces(page, app.name)`，结果按应用名分组写入 `config/app-interfaces.json`。

### 5. 子路线解耦

子路线 config 增加 `data.appName` 与 `data.templateName`（如尚未存在）。Route 中：

```ts
const appName = CONFIG.data.appName;
const templateName = CONFIG.data.templateName;
const proxyBaseUrl = getPreparedProxyBaseUrl(appName);
```

不再 import `PREPARED_APP_NAME` / `PREPARED_TEMPLATE_NAME`。

### 6. 报告生成

`playwright.config.ts` 已配置自定义 reporter：

```ts
reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'report' }],
    ['./reporting/reporter.ts'],
],
```

跑 `main.spec.ts` 即可自动生成 `reporting/output/index.html`。`main.route.ts` 仅在控制台打印报告路径，方便查看。

## 接口与输入输出

### prepared-state.ts

**导出常量：**
- `PREPARED_TEMPLATE_NAME: string` — 主策略模板名（`auto_strategy_template`）。
- `PREPARED_TEMPLATE_DESC: string`。
- `PREPARED_APP_NAME: string` — 注册表第一个应用名（兼容旧代码）。

**导出函数：**
- `getPreparedRunId(): string`
- `getPreparedApp(appName: string): PreparedApp`
- `getPreparedProxyBaseUrl(appName?: string): string`

### pre-test-setup.route.ts

**输入：** `page: Page`
**输出：** 无；副作用：重建模板、确保应用存在并开启防护、发现接口。

### pre-test-setup-cleanup.route.ts

**输入：** `page: Page`
**输出：** 无；副作用：关闭所有应用防护、关闭主模板。

### 子路线 config JSON

新增字段：
- `data.appName: string`
- `data.templateName: string`

### main.route.ts

在 `runMainRoute` 末尾输出报告路径日志。

## 错误处理

- `getPreparedApp` 对未注册应用抛错，tsc + 运行时发现。
- `ensureAppWithForm` 创建失败时抛出，pre-test 步骤失败。
- 接口发现失败记录日志但不阻断后续应用（与当前行为一致）。
- 子路线自身错误由 `main.route.ts` 的 `runStep` 捕获并继续后续步骤。

## 测试策略

1. `npx tsc --noEmit` 全量类型检查。
2. 单跑 `pre-test-setup.spec.ts`，人工检查 `config/app-interfaces.json` 包含两个应用分组。
3. 单跑 `access-control.spec.ts` 验证代理测试页可用。
4. 整跑 `main.spec.ts`（不加 `--reporter=list`），确认 `reporting/output/index.html` 更新且包含所有子路线结果。

## 验收标准

- [ ] `pre-test-setup.route.ts` 启动时重建 `auto_strategy_template`。
- [ ] `auto_LLM_server_real` 与 `auto_LLM_server_test_page` 在 pre-test 后均存在、已绑定模板、防护开启。
- [ ] `config/app-interfaces.json` 按应用名分组，且每个分组非空。
- [ ] `access-control` 子路线从 `auto_LLM_server_test_page` 代理发流量并通过。
- [ ] `inner-api-compliance-testing` 子路线从 `auto_LLM_server_real` 代理发流量并通过。
- [ ] `main.spec.ts` 跑完后 `reporting/output/index.html` 存在且内容更新。

## 回滚方案

若改造导致主路线不稳定：
1. 恢复 `prepared-state.ts` 为单应用常量实现。
2. 恢复 `pre-test-setup.route.ts` / `pre-test-setup-cleanup.route.ts` 为单应用逻辑。
3. 子路线恢复使用 `PREPARED_APP_NAME` / `PREPARED_TEMPLATE_NAME`。
4. 保留 `llm-application.config.json` 不变。
