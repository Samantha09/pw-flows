# 账号安全触发类用例教训（API越权访问检测 + 其余 6 风险实证，2026-07-22～07-23）

## 一、越权评估只认「真实已发现接口」

API越权访问检测的规则前缀必须填**该应用已发现的接口路径**：合成路径
（如 `/api/overreach-{{runId}}`）产品根本不评估，规则建了流量发了也不会产生告警。
实证：改用真实接口 `GET /api-compliance/mock/order/create` 后，告警立即产生——
「账号访问大模型应用auto_LLM_server_real接口，疑似存在API越权访问检测」（即使该接口
对 GET 响应 405，网关评估与告警不受影响）。

## 二、接口来源：按应用分组，app-interfaces.json 优先，接口 tab 兜底

用户约定（2026-07-22）：「接口从应用卡片接口 tab 拿」「app-interfaces.json 有可用接口
直接用，没有才去获取」；且 **pre-test 应用与账号安全应用是两个不同应用**，接口不能混用。

实现为 `traffic.ops.ts pickDiscoveredInterface(page, appName, interfaceIndex = 0)`：

1. 文件路径：`demo-apps/aisecgw-demo/config/app-interfaces.json`（**已从 maf/config 迁出**，
   避免 maf 与 demo-apps 职责混淆）；
2. 结构按 `apps.<应用名>.interfaces` 分组，支持多个 LLM 应用各自保存接口列表；
3. 解析「接口名称」列（形如 `GET /xxx`），**过滤三类脏数据**：fixed 列副本产生的
   「编辑删除」行、`{string}` 路径模板、根路径 `/`；去重，GET 优先；
4. 新增 `interfaceIndex` 参数，**可为不同风险分配不同真实接口**，避免所有用例撞到同一路径；
5. 文件缺失/无可用接口时，现场进应用详情「接口」tab 用
   `LLMApplicationDetailPage.readInterfaceList()` 读取（同一过滤逻辑）；
6. 仍为 null 由调用方抛错（应用没有已发现接口，越权用例无从谈起）。

规则 prefixPath/prefixMethod 与 traffic method/path 在 config 里写哨兵
`$appInterfacePath`/`$appInterfaceMethod`，ops 运行时统一替换，保证规则与流量同一接口。
不同风险在 `traffic.interfaceIndex` 指定第几个可用接口（0 起）。

## 三、角色语义（用户指示）

角色在 业务设置→LLM应用→应用卡片「角色」页 管理；`ensureRoleFromCard` 幂等确保存在
（存在即复用，**保留不删**）。角色**不绑账号**——白名单外的一切访问即越权
（codegen 实证未绑定也触发告警）。规则里把该角色配进「角色白名单」，流量不带任何
角色/账号身份即为白名单外访问。

## 四、规则表单三坑（本次全踩）

1. 「规则描述」是**产品预填只读 textarea（disabled）**，不可填——dump 只查可见性
   没查 disabled 导致误配（可见 ≠ 可填，已补进 form-discovery-methodology.md）；
2. 「风险等级」恒 display:none，是结构性隐藏不是条件渲染，不配置；
3. 配置字段集先对齐 codegen 演示的点击集合（最小充分集合），演示外的字段要有
   dump 证据证明可编辑才加。

## 五、触发类流程纪律

- 建规则/改阈值后**等 2s 再发流量**（规则下发延迟，用户既有约定）；
- 告警轮询 **10s 超时退出**（用户约定：查日志要有超时退出机制）；
- prepare/restore 两段式：告警断言完成后再删规则+还原开关（告警引擎聚合延迟）；
- 新增 config 字段集先过**回放探针**（开弹窗→填写→提交→删除，30s），全绿再进路线。

## 六、故意输错密码的代价（撞库用例已 skip）

撞库用例连续失败登录触发 Dify `429 email_code_login_limit` 锁定账号，锁定期间
真密码也登不上。2026-07-22 两个 Dify 账号全部锁定，用户指示「不再故意输错密码测试」，
撞库用例在 config 标记 `skip: true`（路线只记日志不执行），恢复时间待用户确认。
触发类用例设计时把「流量对账号的副作用」列入评估：能不用真账号就不用，
必须用就控制次数并预留解锁路径。

相关：`form-discovery-methodology.md`（回放门/dump 标准）、
`antd-select-dropdown-handling.md`（下拉七条）。

---

## 七、其余 6 个非 API 类风险当前无法单条流量触发（2026-07-23 实证）

异地登录、非工作时间访问、弱口令登录、IP异常风险、多账号公用风险、未授权访问行为风险
在现有规则默认阈值/基线配置下，**单条流量均不产生风险告警**：

- 异地登录：需要账号有「常用 IP 基线」，再从差异 IP 登录才会触发；单次带 `X-Forwarded-For`
  的登录不够；
- 非工作时间访问：规则默认工作时间「周一～五 09:00~18:00」，当前时间虽在范围外，但产品
  似乎仍以子规则/内置规则生效逻辑为准，新建空规则未覆盖默认配置；
- 弱口令登录：Dify 自身在校验阶段就拒绝短密码（返回 400），网关侧若要在登录成功后检测，
  需真实账号使用弱口令并成功登录，当前环境不可行；
- IP异常风险 / 多账号公用风险：默认规则含「异常 IP 访问敏感数据超出基线 100 次」之类阈值，
  单条/少量流量远未达到；
- 未授权访问行为风险：依赖 token/会话/角色授权配置，默认规则需要特定会话状态。

**教训**：非 API 类账号安全风险大多依赖「基线 + 阈值 + 账号状态」，设计用例前要先 dump
规则默认文案/编辑弹窗，确认触发条件是否可达；不要盲目换接口就认为能触发。

## 八、安全审计「全部」tab 只记录 200 和被阻断/告警请求

2026-07-23 实证：
- `GET /signin` 200 → 记录为「业务访问 / 无风险 放行」；
- `POST /console/api/login` 200 → 记录为「登录事件 / 无风险 放行」；
- `GET /signin` 405（API越权阻断）→ 记录为「风险告警 / 高风险 阻断」；
- `POST /console/api/login` 400 → **不记录**；
- `POST /v1/chat/completions` 404 → **不记录**；
- `GET /console/api/xxx` 401 → **不记录**。

因此审计断言不能把 400/404/401 的落点也纳入「必须出现」的期望；按实际响应诚实地
成功/失败，而不是用宽松匹配让所有用例借某一条记录通过。

## 九、审计日志断言必须按「方法 + 路径 + 时间窗」精确归属

早期用 `expectAnyRecordInAllLogs`（只看应用名 + 时间不早于发送时间），结果 7 条用例全部
命中 API越权 阻断 `GET/signin` 的同一行，造成「日志都有」的假象。改为
`expectRequestRecordInAllLogs(method + path, sendTime ±5s)` 后，才暴露出：

- 只有 200 / 阻断请求有记录；
- 不同用例的日志记录相互独立；
- 400/401 用例真实缺失记录。

## 十、Dify 登录接口需要完整浏览器头

`POST /console/api/login` 缺头会返回 415/400 等错误，不被记录为登录事件。必须带：
`Origin`、`Referer`、`authorization: Bearer`、`content-type: application/json`、
`User-Agent` 等（见用户 2026-07-22 提供的 curl）。请求体还要带 `language` 和
`remember_me`，否则 Dify 可能按参数缺失处理。

弱口令登录造流量时，用假账号 + 弱密码仍会返回 400（Dify 校验密码长度/复杂度），
但请求已完整走到登录接口，可用于「尝试弱口令」场景；只是该 400 请求不会进安全审计。

## 十一、多应用接口不能混为一谈

`AI安全网关自动化测试应用`（pre-test 固定应用）与 `auto_LLM_server_real`（账号安全/
API合规 用的 Dify 应用）是**两个独立应用**，代理地址、接口列表都不同。把 pre-test 发现
的接口（`/ai-dify`、`/chatgpt-vuln-lab` 等）直接给 `auto_LLM_server_real` 用会 404。
`app-interfaces.json` 必须按应用名分组，`pickDiscoveredInterface` 必须按 `appName` 读取。
