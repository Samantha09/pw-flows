# 账号安全 tab 测试用例（含 API合规 JSON 配置通用处理）

## 背景

用户方向（2026-07-22）：
1. 账号安全 tab（策略模板详情页）测试用例要**参考昨天 API合规 的测试用例**；
2. **把 API合规 的 JSON 配置通用处理**——测试用例的 JSON 配置保证全局化格式一致（统一三段式）；
3. **适合通用的就通用，不强行通用**——page/ops/route 尽量参考 API合规 模式，但不做大规模基类抽取/迁移。

探查已完成（产出在 `logs/account-security-*.json`、`logs/risk-warning-*.json`），关键事实：

- 账号安全是策略模板详情页 10 个 tab 之一，与 API合规 同构（CommonPolicy：总开关 + 内置风险表 + 行内「设置」抽屉 + 子规则编辑弹窗）。
- 顶层表列：`勾选框 / 风险名称 / 描述 / 风险等级 / 是否启用 / 告警 / 防护措施 / 操作`；总开关文案「账号安全策略总开关」。
- 已确认 8 个内置风险行（行名带子规则数后缀如「登录接口撞库（1）」）：登录接口撞库、僵尸账号突发访问、异地登录、非工作时间访问、弱口令登录、IP异常风险、多账号公用风险、未授权访问行为风险。
- 撞库「设置」抽屉 = 子规则表（规则内容/风险等级/操作）+ 添加；子规则「编辑」弹窗标题「编辑登录接口撞库规则」，含规则描述/风险等级/阈值组合「登录失败 [5] 分钟内登录失败超过 [500] 次」（`.ant-input-number`）/白名单/生效时间，按钮 取消/确定。
- 风险告警页 `#/realTimeProtection/riskWarning`：tabs 异常行为告警（默认激活）/API合规性告警/告警列表/忽略记录/威胁IP；列含 告警名称（带等级前缀）/发生时间（首次+最近）/告警类型/大模型应用/风险主体；无刷新按钮（轮询用 tab 重切触发刷新）。
- 测试资源：`auto_strategy_template` + `auto_LLM_server_real`（代理 http://172.16.53.199:3390/）+ 两个 Dify 账号（login.env），均已就绪。**失败登录不需要真密码**。

## 目标

1. **JSON 配置通用处理**：账号安全 config 与 API合规 严格同构（三段式 `_docs/metadata/data`、testCases 元素 id+name、traffic/ruleForm 键名一致）；traffic 配置类型上移为通用类型，两处共享。
2. **账号安全用例**：基于 config 驱动，按 API合规 同构的「route 编排 + failures 末尾统一断言」实现；page/ops 参考 API合规 写法（仓库惯例为按需拷贝 helper），不改 API合规 稳定代码。

## 方案

### 阶段 A：JSON 配置通用处理（类型层）

| # | 事项 | 位置 | 说明 |
|---|------|------|------|
| A1 | 通用 traffic 配置类型 `TrafficCaseConfig` | `modules/traffic/traffic-case.config.ts`（新） | 现 `ApiComplianceTrafficConfig`（定义在 API合规 config.ts，却被 traffic-verify 等反向依赖）上移并改名；扩展 `type: 'difyLogin' \| 'difyLoginFailed'` 与 `account?/attempts?` 可选字段；API合规 config.ts 以 `export type ApiComplianceTrafficConfig = TrafficCaseConfig` 别名兼容（纯类型层，消费方零改动） |
| A2 | 账号安全 config + 包装层 | `config/protection-setting/account-security.config.json`（新）、`modules/protection-setting/account-security/account-security.config.ts`（新） | 严格三段式；包装层走共享 `config-loader`（loadJsonConfig/replacePlaceholders），模式同 API合规 config.ts |

### 阶段 B：天然共享的工具下沉

| # | 事项 | 位置 | 说明 |
|---|------|------|------|
| B1 | Dify 登录流量工具 | `modules/traffic/dify-login.utils.ts`（新） | `loginDifyAccountViaProxy` 自 account-main.ops 迁入（ops 改 import，该函数本就服务多模块）；新增 `sendDifyLoginFailedTraffic`（错误密码 ×N，独立 context，登录响应 4xx/停留 signin 判定失败，返回 sendTime） |
| B2 | 风险告警页断言 | `modules/real-time-protection/risk-warning/risk-warning.{page,ops}.ts`（改） | 脚手架占位补为真实实现（参考 SecurityAuditPage 全局模式）：`switchToTab(tabLabel)` 参数化（收敛重复/断裂的 switchToXxxTab）、`expectAbnormalBehaviorAlarm({markers, appName, account, since, timeoutMs})` 轮询断言（tab 重切刷新 + 列头索引取列 + parseLatestAlarmDisplayTime 比对时间窗） |

### 阶段 C：账号安全 tab 用例（参考 API合规 模式，不改其代码）

**config**：`config/protection-setting/account-security.config.json`

- `_docs`：description + 各字段说明（含 kind=inputNumber、type=difyLoginFailed 两个同构扩展的说明）；
- `metadata`：module/moduleKey/feature/placeholder + templateName=`auto_strategy_template` + tabName=`账号安全`；
- `data`：`appName`、`masterSwitchLabel`、`accounts[]`（同 main-analysis config 结构：name+passwordEnv）、`alarmTarget`（风险告警菜单+tab）、`testCases[]`；
- `testCases[]` 元素必含 `id`（英文，代码按键）+ `name`（页面行名，UI 定位）+ `category`：
  - `primary` = 登录接口撞库（触发类主用例）：`subRuleEdit`（子规则阈值编辑；fields 复用 ruleForm 引擎格式，kind 扩展 `inputNumber` + `index`）+ `traffic`（type=`difyLoginFailed`，account/attempts/auditMarkers，键名与 API合规 一致）；
  - `builtin` = 其余 7 个风险（结构 smoke：行存在 + 设置抽屉列头 + 启用开关切换还原）。

**模块**：`modules/protection-setting/account-security/{account-security.page.ts, account-security.ops.ts}`

- page.ts：`StrategyTemplateAccountSecurityPage`——参考 API合规 page 写法（按需拷贝 drawer/modal/switch/行定位 helper，仓库既有惯例）：switchToAccountSecurityTab、expectColumnsVisible（含「描述」列）、expectRiskRowsVisible(names)、行启用/告警开关、策略总开关、openSettingsDrawer/closeDrawer、openSubRuleEditModal、`readNumberInputValues`/`setNumberInputValue`（快照/修改 .ant-input-number 阈值）、submitModal/cancelModal；
- ops.ts：`openAccountSecurityTab`、`exerciseCredentialStuffingCase`（开总开关/行开关（记录原值）→ 抽屉改阈值（先快照）→ 等 2s → 发失败登录流量 → finally 还原阈值与开关 → 返回发送信息）、`smokeBuiltinRisk`（行存在 + 抽屉列头 + 启用开关切换还原）。

**路线**：`routes/protection-setting/account-security.route.ts` + `account-security.spec.ts`（薄壳，timeout 600s）

编排与 API合规 route 同构：
1. 确认已登录；
2. 进入账号安全 tab，结构断言（总开关文案 + 列头 + testCases 全部行名可见）；
3. `[登录接口撞库]` 主用例 step（失败 catch 收集进 failures，finally 尽力还原）；
4. builtin 风险逐个 smoke step（失败收集）；
5. 「风险告警统一断言」step：`expectAbnormalBehaviorAlarm`（markers=登录接口撞库、appName、account、since=sendTime，轮询 ≤120s）；
6. `expect(failures).toEqual([])` 统一断言。

**明确不做**（不强行通用）：
- 不抽取策略模板 tab 基类，不迁移 API合规 page；
- 不为 ruleForm 引擎做超出账号安全需要的扩展（仅新增 inputNumber 一种 kind，写在账号安全 page 内，不动 API合规 的引擎实现）。

## 涉及文件

- 新：`modules/traffic/traffic-case.config.ts`、`modules/traffic/dify-login.utils.ts`
- 新：`modules/protection-setting/account-security/account-security.{config,page,ops}.ts`
- 新：`config/protection-setting/account-security.config.json`
- 新：`routes/protection-setting/account-security.{route,spec}.ts`
- 改：`modules/protection-setting/inner-api-compliance-testing/inner-api-compliance-testing.config.ts`（traffic 类型别名，2 行）
- 改：`modules/traffic/traffic-verify.utils.ts`（import 来源改为 traffic-case.config）
- 改：`modules/main-analysis/account-main/account-main.ops.ts`（loginDifyAccountViaProxy 改自 dify-login.utils import）
- 改：`modules/real-time-protection/risk-warning/risk-warning.{page,ops}.ts`（真实断言实现）
- 随用例提交 4 个账号安全探查 spec（routes/protection-setting/account-security-*-discovery.spec.ts、routes/main-analysis/account-security-discovery.spec.ts）

## 验收标准

1. `npx tsc --noEmit` 通过。
2. 账号主体 spec 回归通过（验证 dify 工具下沉无回归）；API合规 仅类型别名改动，tsc 覆盖即可。
3. 账号安全 spec 实跑通过：撞库阈值调低后 5 次失败登录在风险告警·异常行为告警 tab 断言到「登录接口撞库」记录（应用=auto_LLM_server_real、风险主体=panyong@secsmart.com、时间不早于发送时间）；阈值与开关已还原。
4. 账号安全 config JSON 与 API合规 同构：三段式 `_docs/metadata/data`、testCases 元素 id+name、traffic/ruleForm 键名一致（扩展键写入 _docs）。

## 回滚方案

- 新增文件直接删除即可；traffic 类型上移有别名兼容，删除新文件不影响 API合规 编译。
- 不改 API合规 page/ops/route，无回归风险面。
- 测试产生的风险告警记录为正常测试痕迹（按时间窗过滤，重复跑互不影响）；阈值/开关由 finally 还原。
