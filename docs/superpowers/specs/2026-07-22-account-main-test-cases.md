# 主体分析 → 账号主体 测试用例 — 接口设计

## 问题分析

1. 账号主体页数据来源于流量分析：无流量时「暂无数据」。造数据的方式实测为「经应用代理完成 Dify 邮箱登录」（秒级入库），不需要对话消息。
2. 两个 Dify 账号共用同一代理地址；同一 browser context 登录会互相顶掉会话，因此每个账号用**独立 browser context** 登录后即关闭。
3. 凭据不能进 git：config 声明 `passwordEnv` 键名，route 运行时读 `process.env`，缺失即中文报错提示补 login.env。

## 配置 Schema（config/main-analysis/main-analysis.config.json）

沿用统一三段式；`metadata.placeholder` 由 true 改为 **false**（不再是脚手架占位）。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.appName` | string | 产生账号流量的目标应用名，需与 `business-setting/llm-application.config.json` 中 `apps[].name` 一致（代理地址从该 config 读取，不在此重复声明） |
| `data.accounts[]` | `{ name, passwordEnv }` | Dify 邮箱账号：name 为登录邮箱（即表格「账号名称」列期望值）；passwordEnv 为 login.env 中密码键名 |
| `data.testCases[].expectColumns` | string[] | 页面结构冒烟：表格列头需**包含**的列名序列（不要求全等/顺序，产品加列不碎） |
| `data.testCases[].traffic` | `{ type: 'difyLogin' }` | 造流量方式标记：浏览器独立 context 经代理打开 Dify → 邮箱登录 → 关闭。`difyLogin` 为本页面专用类型，不进通用 `sendHitCaseTraffic`（proxyRequest/browserPage 语义不同） |
| `data.testCases[].expect.appNameColumn` | string | 账号主体行需校验的「所属应用」列名（固定值「大模型应用」） |

## 接口设计（TS 改动点）

### 1. account-main.page.ts（重写为真实实体，类名不变）

```ts
export class MainAnalysisAccountMainPage {
    pageHeading: Locator;                       // .t-sec-title-bar 含「账号主体」
    searchInput / searchButton: Locator;        // .t-content 内 .ant-input-search（沿用 scaffold 定位器，实测可用）
    navigateViaMenu(): Promise<void>;           // 保留
    expectLoaded(): Promise<void>;              // 保留
    columnHeaderTexts(): Promise<string[]>;     // .ant-table-thead th 文本数组
    rowByAccountName(name: string): Locator;    // .ant-table-tbody tr.ant-table-row 含 name
    cellTextByColumnName(row: Locator, column: string): Promise<string>;  // 按表头列名定索引取 td 文本
}
```

### 2. account-main.ops.ts（重写）

```ts
navigateToPage(page): Promise<void>                                   // 保留
expectPageStructure(page, expectColumns: string[]): Promise<void>     // 标题+搜索区可见，列头包含断言
searchAccount(page, name: string): Promise<void>                      // 填搜索框 → 点搜索 → 等表格刷新
expectAccountSubjectRow(page, name, opts: { appName: string; appNameColumn: string; timeoutMs?: number }): Promise<void>
    // 轮询（每 5s 重搜，默认 120s）至行出现；出现后断言应用列文本 === appName
loginDifyAccountViaProxy(browser: Browser, proxyBaseUrl: string, account: { name: string; password: string }): Promise<void>
    // 独立 context（ignoreHTTPSErrors）→ goto proxyBaseUrl → 邮箱/密码表单提交 → 等 URL 含 /apps → close
```

### 3. account-main.route.ts（重写，config 驱动）

```ts
const CONFIG = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../config/main-analysis/main-analysis.config.json')));

runAccountMainRoute(page):
  1. 确认已登录（ensureLoggedIn）
  2. 页面结构冒烟（navigateToPage → expectPageStructure(testCases['page-structure'].expectColumns)）
  3. Dify 登录造流量：proxy = loadLLMAppResourceConfig().data.apps.find(name === CONFIG.data.appName) 取代理地址；
     逐账号 loginDifyAccountViaProxy(page.context().browser(), proxy, { name, password: process.env[passwordEnv] ?? throw })
  4. 账号主体断言：逐账号 expectAccountSubjectRow（轮询出现 + 应用列 === data.appName）
  5. 搜索过滤：searchAccount(账号1) → 账号1 行在 且 账号2 行不在
```

## 输入输出与错误处理

- 配置加载缺失/非法即抛错（同既有 route 模式）。
- `passwordEnv` 对应环境变量缺失：抛中文错误「login.env 缺少 `<键名>`（Dify 账号 `<name>` 的密码）」。
- Dify 登录失败（表单未找到/未跳转 /apps）：断言失败即步骤失败，截图留证（fixtures 全局 screenshot: 'on'）。
- 账号行轮询超时（默认 120s，实测秒级）：expect 报错含账号名与已等待时长。

## 测试策略

1. `npx tsc --noEmit`。
2. 实跑 `account-main.spec.ts --workers=1`（不加 --reporter=list）：两账号出现 + 应用列正确 + 搜索过滤正确。
3. 重复运行验证幂等（账号已存在时仍通过）。
