# 账号安全 tab 测试用例 specs（含 traffic 配置类型通用处理）

配套 plan：`docs/superpowers/plans/2026-07-22-account-security-tab-test-cases.md`

## 1. 通用 traffic 配置类型（A1）

`modules/traffic/traffic-case.config.ts`（新）：

```typescript
/** 通用命中流量配置（JSON config 的 traffic 子结构，全局键名一致）。 */
export interface TrafficCaseConfig {
    /** proxyRequest=经代理 Node fetch；browserPage=浏览器页面导航；
     *  difyLogin/difyLoginFailed=Dify 登录流量（成功/失败），由 dify-login.utils 消费 */
    type?: 'proxyRequest' | 'browserPage' | 'difyLogin' | 'difyLoginFailed';
    method?: string;
    path: string;                       // difyLogin* 时可为 '/'（登录走根路径跳 signin）
    headers?: Record<string, string>;
    body?: string;
    query?: Record<string, string>;
    auditMarkers: string[];             // 断言匹配标记（审计行/告警行文本）
    /** difyLogin* 专用：账号名（对应 config data.accounts[].name） */
    account?: string;
    /** difyLoginFailed 专用：失败尝试次数（默认 5） */
    attempts?: number;
}
```

- API合规 config.ts：`export type ApiComplianceTrafficConfig = TrafficCaseConfig;`（别名，原定义删除；`API_COMPLIANCE_TEMPLATE_HIT_CASES` 等推导类型不变）。
- traffic-verify.utils.ts：改从 traffic-case.config import `TrafficCaseConfig`，函数签名里的 `ApiComplianceTrafficConfig` 全部换为 `TrafficCaseConfig`（行为零变化）。

## 2. Dify 登录流量工具（B1）

`modules/traffic/dify-login.utils.ts`（新）：

```typescript
export interface DifyLoginAccount { name: string; password: string; }

/** 经代理完成一次 Dify 邮箱登录（独立 context），成功断言落在 /apps。
 *  自 account-main.ops 迁入，实现不变。 */
export async function loginDifyAccountViaProxy(
    browser: Browser, proxyBaseUrl: string, account: DifyLoginAccount
): Promise<void>;

/** 经代理发 N 次错误密码登录（独立 context，每次新页面，间隔约 1s）。
 *  每次等待登录接口响应（4xx）或页面仍停留 /signin 判定为一次失败尝试；
 *  返回首次发送前的 recordSendTime（供告警时间窗断言）。 */
export async function sendDifyLoginFailedTraffic(
    browser: Browser, proxyBaseUrl: string,
    opts: { account: string; wrongPassword?: string; attempts?: number }
): Promise<RecordedSendTime>;
```

错误处理：单次尝试异常（导航超时/选择器未命中）记日志继续下一次（撞库按请求计数，个别页面异常不影响触发）；`attempts` 默认 5。

## 3. 风险告警页断言（B2）

`risk-warning.page.ts`（脚手架占位补实，保留已有 getter 不删）：

```typescript
class RealTimeProtectionRiskWarningPage {
    async switchToTab(tabLabel: string): Promise<void>;   // .ant-tabs-tab filter hasText → click → active 断言
    async expectAlarmRecord(opts: {
        markers: readonly string[];      // 告警名称列需含其一（行文本带风险等级前缀，按子串匹配）
        appName?: string;                // 「大模型应用」列精确匹配
        account?: string;                // 「风险主体」列子串匹配
        since?: RecordedSendTime;        // 「发生时间」列「最近」不早于它（parseLatestAlarmDisplayTime）
        timeoutMs?: number;              // 默认 120_000
        pollMs?: number;                 // 默认 5_000
    }): Promise<string>;                 // 返回命中行文本
}
```

- 轮询刷新：页面无刷新按钮——每轮先切到相邻 tab（告警列表）再切回目标 tab 强制重查，再读表。
- 列读取：按列头文本取索引（`cellTextByColumnName` 模式，同账号主体 page）。
- 时间比对：`parseLatestAlarmDisplayTime(cellText)`（utils/time-format 已有，专为「首次：…最近：…」格式）。

`risk-warning.ops.ts`：收敛——保留 `navigateToPage`/`expectPageLoaded`，新增 `expectAbnormalBehaviorAlarm(page, opts)`（navigate → switchToTab('异常行为告警') → page.expectAlarmRecord）；删除/合并断裂的重复 switchToXxxTab 系列（先 grep 确认无消费方再删，有消费方则保留并改为委托 `switchToTab`）。

## 4. 账号安全 config（A2）

`config/protection-setting/account-security.config.json`：

```jsonc
{
  "_docs": {
    "description": "防护设置 → 策略模板 → 账号安全 tab 子路线的用户输入与测试数据配置",
    "placeholders": "同全局：{{runId}}、{{timestamp}}、{{dynamic:默认值}}",
    "testCases": "元素必含 id（英文标识）与 name（页面风险行名，UI 定位，行名后缀的子规则数如（1）不写）；category=primary 触发类主用例 / builtin 结构 smoke",
    "subRuleEdit": "子规则阈值编辑配置（primary 用）：ruleContentPattern 定位抽屉子规则行；fields 复用 ruleForm 引擎格式，本模块支持 kind=inputNumber（index=弹窗内第几个 .ant-input-number，0 起；value=目标值字符串）",
    "traffic": "命中流量配置（全局键名一致）：type=difyLoginFailed 为 Dify 失败登录流量（account 对应 data.accounts[].name，attempts 尝试次数）；auditMarkers 为风险告警行匹配标记"
  },
  "metadata": {
    "module": "防护设置", "moduleKey": "protection-setting",
    "feature": "account-security", "placeholder": false,
    "templateName": "auto_strategy_template", "tabName": "账号安全"
  },
  "data": {
    "appName": "auto_LLM_server_real",
    "masterSwitchLabel": "账号安全策略总开关",
    "accounts": [
      { "name": "panyong@secsmart.com", "passwordEnv": "DIFY_LOGIN_PASSWORD" },
      { "name": "zhangshirui@secsmart.com", "passwordEnv": "DIFY_LOGIN_PASSWORD_2" }
    ],
    "alarmTarget": { "menu": ["实时防护", "风险告警"], "tabName": "异常行为告警" },
    "testCases": [
      {
        "id": "credentialStuffing",
        "name": "登录接口撞库",
        "category": "primary",
        "subRuleEdit": {
          "ruleContentPattern": "登录失败",
          "fields": [ { "kind": "inputNumber", "index": 1, "value": "3" } ]
        },
        "traffic": {
          "type": "difyLoginFailed",
          "account": "panyong@secsmart.com",
          "attempts": 5,
          "auditMarkers": ["登录接口撞库"]
        }
      },
      { "id": "zombieAccess", "name": "僵尸账号突发访问", "category": "builtin" },
      { "id": "offsiteLogin", "name": "异地登录", "category": "builtin" },
      { "id": "offHoursAccess", "name": "非工作时间访问", "category": "builtin" },
      { "id": "weakPasswordLogin", "name": "弱口令登录", "category": "builtin" },
      { "id": "abnormalIp", "name": "IP异常风险", "category": "builtin" },
      { "id": "multiAccountShare", "name": "多账号公用风险", "category": "builtin" },
      { "id": "unauthorizedAccess", "name": "未授权访问行为风险", "category": "builtin" }
    ]
  }
}
```

`account-security.config.ts`：接口 `AccountSecurityAccount`/`AccountSecuritySubRuleEdit`/`AccountSecurityTestCase`/`AccountSecurityRawConfig`；`loadJsonConfig` 加载；导出 `accountSecurityConfig`、`ACCOUNT_SECURITY_TAB/TEMPLATE_NAME/APP_NAME`、`ACCOUNT_SECURITY_PRIMARY_CASE`（category==='primary'）、`ACCOUNT_SECURITY_BUILTIN_CASES`、`findAccountByName(name)`（密码经 `process.env[passwordEnv]` 读取，缺失抛中文错）。

## 5. 账号安全 page/ops（C）

`account-security.page.ts`：`StrategyTemplateAccountSecurityPage`

```typescript
// tab 与加载（参考 API合规 page 同款实现，topRoot=.ant-tabs-tabpane-active .page-risk-strategy）
async switchToAccountSecurityTab(): Promise<void>;
async expectLoaded(): Promise<void>;
async waitForTableLoaded(): Promise<void>;
// 顶层结构
async expectColumnsVisible(): Promise<void>;          // 风险名称/描述/风险等级/是否启用/告警/防护措施/操作
async expectMasterSwitchVisible(): Promise<void>;     // 账号安全策略总开关
async expectRiskRowsVisible(names: readonly string[]): Promise<void>;
// 开关（返回操作前状态，供还原；setSwitchChecked 幂等）
async setMasterSwitch(enabled: boolean): Promise<boolean>;
async setRiskEnabled(riskName: string, enabled: boolean): Promise<boolean>;
async setRiskAlarmEnabled(riskName: string, enabled: boolean): Promise<boolean>;
async hasRiskAlarmSwitch(riskName: string): Promise<boolean>;
// 设置抽屉与子规则编辑
async openSettingsDrawer(riskName: string): Promise<void>;   // 行内「设置」（data-row-key 跨固定列取候选，点可见者）
async expectDrawerColumnsVisible(): Promise<void>;           // 规则内容/风险等级/操作
async closeDrawer(): Promise<void>;
async openSubRuleEditModal(contentPattern: string | RegExp): Promise<Locator>; // 子规则行「编辑」→ 返回 modal
async readNumberInputValues(modal: Locator): Promise<string[]>;                // .ant-input-number input 快照
async setNumberInputValue(modal: Locator, index: number, value: string): Promise<void>; // fill + toHaveValue
async submitModal(modal: Locator): Promise<void>;
```

错误处理：
- 阈值框数量 < index+1 → 抛出中文错并附弹窗文本片段（定位事实不符，便于排障）；
- submitModal 等待关闭失败 → 收集校验提示/toast/表单值抛错（同 API合规 submitModal 模式）；
- 行开关操作返回先验状态，ops 层负责还原。

`account-security.ops.ts`：

```typescript
async openAccountSecurityTab(page: Page): Promise<StrategyTemplateAccountSecurityPage>;
  // openTemplateSettingsByName(templateName) → switchToAccountSecurityTab → expectLoaded → waitForTableLoaded

interface AccountSecuritySentTraffic { caseName: string; account: string; sendTime: RecordedSendTime; attempts: number; }

async exerciseCredentialStuffingCase(
    page: Page, browser: Browser, proxyBaseUrl: string,
    testCase: AccountSecurityTestCase, account: AccountSecurityAccount
): Promise<AccountSecuritySentTraffic>;
  // 1) setMasterSwitch(true)、setRiskEnabled/Alarm(true)（各记录原值）
  // 2) openSettingsDrawer → openSubRuleEditModal(ruleContentPattern) → readNumberInputValues 快照
  //    → 按 subRuleEdit.fields 逐个 setNumberInputValue → submitModal → closeDrawer
  // 3) 等 2s（规则下发，用户经验）
  // 4) sendDifyLoginFailedTraffic（密码用错误值，不用真密码；recordSendTime 在首次发送前）
  // 5) finally：重新打开编辑弹窗填回快照值提交；开关还原原值（finally 内异常仅记日志，不掩盖主错误）
  // 返回 { caseName, account, sendTime, attempts }

async smokeBuiltinRisk(page: Page, tab: StrategyTemplateAccountSecurityPage, riskName: string): Promise<void>;
  // 行可见断言 → openSettingsDrawer → expectDrawerColumnsVisible → closeDrawer
  // → setRiskEnabled(false)→setRiskEnabled(原值)（切换还原）
```

## 6. 路线（C）

`runAccountSecurityRoute(page: Page)`：

1. `确认已登录`：ensureLoggedIn；
2. `进入账号安全 tab 并校验页面元素`：openAccountSecurityTab → expectMasterSwitchVisible/expectColumnsVisible/expectRiskRowsVisible(全部 testCases name)；
3. `[登录接口撞库] 阈值调低+失败登录流量` step：从 config 取 primary case 与 account（`process.env[passwordEnv]` 缺失抛中文错）；proxyBaseUrl 由 llm-application config 按 appName 推导（`getLLMAppProxyBaseUrl`，资源路线已有）；调 `exerciseCredentialStuffingCase`，失败 catch → failures 并记日志（finally 已在 ops 内还原现场）；成功则保存发送信息；
4. builtin 循环 step：`[${name}] 结构 smoke` → smokeBuiltinRisk，失败收集 failures；
5. `风险告警统一断言` step：`expectAbnormalBehaviorAlarm(page, {markers: traffic.auditMarkers, appName, account, since: sendTime, timeoutMs: 120_000})`，失败收集 failures；
6. `用例结果统一断言`：`expect(failures).toEqual([])`。

spec 薄壳：`test('策略模板-账号安全 tab 用例', ...)`，`test.setTimeout(600_000)`，调 route。

## 7. 测试策略

1. `npx tsc --noEmit`；
2. 回归：`npx playwright test demo-apps/aisecgw-demo/routes/main-analysis/account-main.spec.ts --workers=1 --reporter=list`（dify 工具下沉影响面）；
3. 实跑：`npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/account-security.spec.ts --workers=1 --reporter=list`（非主路线验证用 list reporter）；
4. 排障：失败时 dump 弹窗/页面 HTML 到 logs/（playwright 附件不留存，preserveOutput:'never'）。
