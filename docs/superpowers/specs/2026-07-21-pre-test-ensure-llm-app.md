# pre-test 确保 LLM 应用资源 — 接口设计

## 问题分析

1. 新应用 `auto_LLM_server_real` 的代理地址（172.16.66.94:3390）与源站（172.16.32.30:8080）都是**显式固定值**，与现有 mock 工厂（按 BASE_URL/TEST_SERVICE_URL env 与 runId 端口池派生）不同源，现有 `addApp`/`ensureAppForTemplate` 无法直接复用，需要 config 驱动的显式表单入口。
2. 模板 `auto_strategy_template` 可能不存在：`addTemplate` 默认 `recreate=false` 已是「同名跳过」的 ensure 语义（`createTemplateIfMissing`），无需新 ops。
3. 应用 ensure 语义与现有预备应用一致：存在即复用、不删不建（53.199 实测删后同端口重建代理监听拉起极慢）。

## 配置 Schema（config/business-setting/llm-application.config.json）

统一三段式骨架；纯资源声明，**不含 testCases**（用例集合对该 config 无意义，scan-ops 对缺省 `data.testCases` 容错为 `?? []`）。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.templates[]` | `{ name, desc }` | 策略模板声明；ensure 语义=存在即复用，不存在才创建（不重建） |
| `data.apps[].name` | string | 大模型应用名称（添加弹窗 `appName` 字段） |
| `data.apps[].templateName` | string | 创建时绑定的策略模板（弹窗 `strategyTemplateId` 字段） |
| `data.apps[].platform` | string | 应用开发平台下拉展示名（弹窗 `appPlatformType`，如 Dify） |
| `data.apps[].proxy` / `target` | `{ protocol: 'HTTP'\|'HTTPS', host, port }` | 代理/源站地址，显式固定值 |
| `data.apps[].balance` | `'轮询'\|'ip hash'` | 负载均衡策略 |
| `data.apps[].websocketEnable` | boolean | WebSocket 开关 |
| `data.apps[].advanced.host` | string | 高级设置 Host（如 `$http_host`） |
| `data.apps[].protectionEnabled` | boolean | 确保存在后是否开启应用防护 |

## 接口设计（TS 改动点）

### 1. modules/application/llm-application.config.ts（新）

```ts
export interface LLMAppTemplateResource { name: string; desc: string }
export interface LLMAppResource {
    name: string; templateName: string; platform: string;
    proxy: LLMAppAddressMock; target: LLMAppAddressMock;
    balance: '轮询' | 'ip hash'; websocketEnable: boolean;
    advanced: { host: string }; protectionEnabled: boolean;
}
export interface LLMApplicationResourceConfig {
    data: { templates: LLMAppTemplateResource[]; apps: LLMAppResource[] };
}
export function loadLLMAppResourceConfig(): LLMApplicationResourceConfig;  // __dirname 相对路径读 JSON
export function toAddAppForm(app: LLMAppResource): AddLLMAppFormMock;       // 资源声明 → 添加弹窗表单
export function getLLMAppProxyBaseUrl(app: LLMAppResource): string;         // 供后续流量路线造流量
```

### 2. modules/application/app.ops.ts（改）

```ts
/** 确保应用存在（显式表单）：同名已存在则复用，不删不建保端口。 */
export async function ensureAppWithForm(
    page: Page, form: AddLLMAppFormMock, options?: { strategyTemplateName?: string }
): Promise<void>;
// ensureAppForTemplate 改为委托 ensureAppWithForm（行为不变）
```

### 3. routes/pre-test/pre-test-setup.route.ts（改）

「启用策略模板」步骤后插入（沿用 `runStep` 包装，失败记日志继续）：

```ts
const llmResources = loadLLMAppResourceConfig();
for (const tpl of llmResources.data.templates) {
    // 确保策略模板「name」存在并启用：addTemplate（默认同名跳过）→ 断言行存在 → setTemplateEnabled(true)
}
for (const app of llmResources.data.apps) {
    // 确保应用「name」存在并绑定模板：ensureAppWithForm(..., { strategyTemplateName })
    //   → 断言 appCardExists → protectionEnabled 时 setAppProtectionEnabled(true)
}
```

## 输入输出与错误处理

- 配置加载 `JSON.parse` + `fs.readFileSync`，文件缺失/JSON 非法即抛错（与 basic-access-control.route.ts 同款）。
- 路线步骤全部经 `runStep` 包装：单资源失败记日志继续，不影响既有预备资源步骤（与路线现有风格一致）。
- 模板/应用已存在时 ops 直接复用返回，幂等。

## 环境变量（login.env，gitignored）

```
DIFY_LOGIN_USERNAME=panyong@secsmart.com
DIFY_LOGIN_PASSWORD=1qaz!QAZ
DIFY_LOGIN_USERNAME_2=zhangshirui@secsmart.com
DIFY_LOGIN_PASSWORD_2=1qaz!QAZ
```

本任务不消费；供后续接口发现（Dify 仿真登录）与主体分析-账号主体相关流量路线使用。

## 测试策略

1. `npx tsc --noEmit`。
2. `npx playwright test pre-test-setup.spec --workers=1`（主路线，不加 --reporter=list）端到端：日志含新模板/应用确保步骤，环境中应用卡片存在、绑定模板、防护开启。
3. 重复运行验证幂等（复用不重建）——并入第 2 条的历史运行即覆盖。
