# 账号安全其余策略 CRUD + 流量触发用例

## 背景

- 账号安全 tab 下 10 个风险行，目前只有：
  - `登录接口撞库`：primary 用例（阈值编辑 + 失败登录流量），因 2026-07-22 Dify 账号全锁已标记 `skip`；
  - `API越权访问检测`：trigger 用例（建子规则 + 越权流量 + 告警断言），2026-07-22 已跑通；
- 其余 8 个风险行当前仅做 builtin smoke（行存在 + 抽屉列头 + 开关切换），未验证规则 CRUD 与流量触发：
  1. 僵尸账号突发访问
  2. 异地登录
  3. 非工作时间访问
  4. 弱口令登录
  5. IP异常风险
  6. 多账号公用风险
  7. 未授权访问行为风险
  8. 知识库越权访问

用户指示（2026-07-22）：其余策略也需要 CRUD 和流量触发用例，排在 API越权访问检测完成之后。

## 目标

对账号安全 tab 其余 8 个风险行，按产品实际能力补齐：

1. **支持自定义子规则/阈值编辑的行**：改为 trigger 或 primary 用例，完成「开开关 → 建规则/改阈值 → 等 2s → 造流量 → 风险告警断言 → 还原」闭环；
2. **仅支持结构 smoke 的行**（无添加入口、无编辑入口、或产品侧不评估测试流量）：保留 builtin 并在日志标注原因；
3. 所有改动不破坏已稳定的撞库 skip 状态与 API越权 trigger 流程。

## 关键约束

- **不故意输错密码**：撞库已 skip，其余涉及登录的流量优先用「成功登录」或 proxyRequest，避免再次锁号；
- **真实接口优先**：与 API越权一致，越权/未授权/知识库类规则如需填接口前缀，必须从 `maf/config/app-interfaces.json` 或应用卡片接口 tab 取真实已发现接口；
- **等 2s 再发流量**：规则/阈值下发延迟，用户既有约定；
- **告警轮询 10s 超时退出**：用户约定；
- **prepare/restore 两段式**：告警断言完成后再还原开关/规则；
- **新字段集必过回放探针**：config 字段变更后先跑 30s「开弹窗 → 填写 → 提交 → 删除」探针，再进路线。

## 阶段 1：表单与触发方式发现（一次性探查）

### 1.1 目标

逐行明确：

- 设置抽屉是否为空表；
- 抽屉列头；
- 是否有「添加」入口（自定义规则弹窗）或「编辑」入口（阈值弹窗）；
- 弹窗字段结构与可编辑性（重点识别 disabled/readonly/隐藏字段）；
- 该风险在产品侧的触发语义（需什么流量：登录成功 / 失败 / proxyRequest / 特定 header / 特定时间）。

### 1.2 探查方法

沿用已沉淀方法论（`docs/lessons/form-discovery-methodology.md`）：

1. **只读 dump**：在 `account-security.page.ts` 新增 `dumpRiskDrawerStructure(riskName): Promise<string>`，输出抽屉列头、空表提示、添加/编辑按钮存在性；
2. **弹窗 dump**：对有点击入口的行，dump 弹窗标题、各 `.ant-form-item` 的 label / kind / id / disabled / required；
3. **codegen 兜底**：3 次自研探查搞不定的字段交互，直接请用户 codegen 演示；
4. 新建一次性探针 spec `routes/protection-setting/account-security-remaining-discovery.spec.ts`（不入主路线，timeout 300s），运行后产物落 `logs/account-security-remaining-discovery.json`。

### 1.3 触发方式初步假说（待探查验证或证伪）

| 风险行 | 初步假说 | 流量类型 | 风险点 |
|---|---|---|---|
| 僵尸账号突发访问 | 阈值编辑（如 N 分钟内 M 次），需成功登录流量 | `difyLogin` | 可能依赖账号长期未登录才判定「僵尸」|
| 异地登录 | 可能通过 X-Forwarded-For 伪造来源 IP | `difyLogin` / `proxyRequest` + headers | XFF 假说未验证 |
| 非工作时间访问 | 阈值编辑：把工作时间设为不包含当前时段，再发正常登录 | `difyLogin` | 低风险，只改规则时间 |
| 弱口令登录 | 可能检测登录密码强度 / 常见弱口令 | `difyLogin` | 真账号用弱密码有账号风险；可能触发登录失败 |
| IP异常风险 | 可能检测来源 IP 是否在黑名单/异常段 | `proxyRequest` + headers / `difyLogin` | 需知道产品判定逻辑 |
| 多账号公用风险 | 同一 IP 下多个账号登录 | `difyLogin` 两次 | 账号已锁，需先解锁 |
| 未授权访问行为风险 | 可能类似 API越权（角色白名单） | `proxyRequest` | 抽屉为空表可能性大 |
| 知识库越权访问 | 类似 API越权，但针对知识库资源 | `proxyRequest` | 规则表单未知 |

探查后根据实证调整：不支持创建/编辑的行保留 builtin；支持创建但流量无法可靠触发的行，建规则后只做「规则创建成功」断言，流量触发标为待验证。

## 阶段 2：配置升级（config JSON）

修改 `demo-apps/aisecgw-demo/config/protection-setting/account-security.config.json`：

- 对每个可升级行，category 由 `builtin` 改为 `trigger` 或 `primary`：
  - `primary`：已有内置子规则，通过编辑阈值触发（同撞库模式，但避免失败登录）；
  - `trigger`：抽屉支持「添加」自定义规则（同 API越权模式：建规则 + 流量 + 告警）。
- `subRuleEdit`（primary）或 `subRuleCreate`（trigger）按阶段 1 dump 配置；
- `traffic` 按阶段 1 验证可行的触发方式配置；
- `skip: true` 用于探查后确认「产品侧无法被测试流量触发」或「有账号锁定风险」的行，skipReason 写明原因；
- `_docs.testCases` 与 `_docs.subRuleCreate`/`subRuleEdit` 补充各风险字段与触发方式说明。

## 阶段 3：ops/route 扩展

### 3.1 复用已有范式

- **primary 类（阈值编辑 + 流量）**：复用 `prepareCredentialStuffingHit` / `restoreAccountSecurityCase` 的通用版本，从撞库专用改名为 `preparePrimaryHit` / `restorePrimaryCase`；字段支持 inputNumber 外，如探查发现其它 kind 再扩展。
- **trigger 类（建规则 + 流量）**：复用 `prepareOverreachHit` / `restoreOverreachCase` 的通用版本，改名为 `prepareTriggerHit` / `restoreTriggerCase`；角色 ensure、接口哨兵替换逻辑与 API越权一致。

### 3.2 新增/调整

1. `account-security.config.ts`：
   - 如阶段 2 引入新字段类型，补充类型定义；
   - 导出 `ACCOUNT_SECURITY_PRIMARY_CASES`（除撞库外可能有新的 primary）与 `ACCOUNT_SECURITY_TRIGGER_CASES`。
2. `account-security.ops.ts`：
   - 将撞库专用 `prepareCredentialStuffingHit` / `restoreAccountSecurityCase` 泛化为 `preparePrimaryHit` / `restorePrimaryCase`；
   - 将 API越权专用 `prepareOverreachHit` / `restoreOverreachCase` 泛化为 `prepareTriggerHit` / `restoreTriggerCase`；
   - 保留原函数名作为别名或内联到 route 以兼容历史，但路线统一走新泛化函数；
   - 新增发送「成功登录流量」的辅助：`sendDifyLoginSuccessTraffic(browser, proxyBaseUrl, account)`（基于现有 `loginDifyAccountViaProxy`，只返回 sendTime）。
3. `account-security.page.ts`：
   - 如阶段 1 发现新的表单控件，扩展 `applyRuleFormField`；
   - 新增 `dumpRiskDrawerStructure`（探查用）。

### 3.3 route 改造

`routes/protection-setting/account-security.route.ts`：

- 保留 builtin smoke 循环（仅对仍标记 builtin 的行）；
- 新增 primary 用例循环（除撞库外，可能有新的阈值编辑类）；
- trigger 用例循环泛化，不再只针对 API越权；
- 撞库 skip 逻辑保持不变；
- 每个用例独立 prepare → 告警断言 → restore，失败收集进 failures，末尾统一 `expect(failures).toEqual([])`；
- spec timeout 由当前值评估后调整（预计新增 8 个用例，timeout 900s）。

## 阶段 4：回放探针与验证

1. 对阶段 2 新增的每个 trigger 字段集，新建/复用回放探针 spec（如 `account-security-remaining-form-repro.spec.ts`），30s 内验证「开弹窗 → 填写 → 提交 → 删除」；
2. 对涉及登录流量的用例，先在隔离账号上小批量验证不触发 429/锁定；
3. 全路线实跑，确认告警产生且规则/开关正确还原；
4. `npx tsc --noEmit` 通过。

## 涉及文件

- 新：`docs/superpowers/plans/2026-07-22-account-security-remaining-triggers.md`、本 specs
- 新：`routes/protection-setting/account-security-remaining-discovery.spec.ts`（探查用，可随批入库）
- 改：`demo-apps/aisecgw-demo/config/protection-setting/account-security.config.json`
- 改：`modules/protection-setting/account-security/account-security.{config,page,ops}.ts`
- 改：`routes/protection-setting/account-security.route.ts`、`account-security.spec.ts`
- 改：`modules/traffic/dify-login.utils.ts`（可能新增成功登录返回 sendTime 的包装）
- 新/改：回放探针 spec（按阶段 2 字段集决定一个还是多个）

## 验收标准

1. 阶段 1 产出 `logs/account-security-remaining-discovery.json`，8 个风险行的抽屉结构、弹窗字段、触发方式清晰；
2. 阶段 2 config 中每个风险行 category 与配置经过探查实证，无「拍脑袋」字段；
3. 所有升级为 trigger/primary 的行完成：开开关 → 建规则/改阈值 → 等 2s → 发流量 → 风险告警断言 → 还原；
4. 路线实跑失败列表为空；
5. `npx tsc --noEmit` 通过；
6. 主路线 `npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/account-security.spec.ts --workers=1` 通过（不加 `--reporter=list`）。

## 回滚

按阶段分别提交；config/ops/route 改动均为账号安全子路线内部，回滚对应提交即可恢复当前状态（撞库 skip、API越权 trigger 不变）。
