# 数据安全策略 CRUD 与 API越权访问造流量测试用例

## 背景

- 「数据脱敏」「数据泄露」两个 tab 目前只有脚手架占位用例（导航 + expectLoaded + 按钮可见），没有真实测试内容（用户原话："数据脱敏/数据泄露也没用啊"）。
- 用户要求（2026-07-22）：
  1. **数据安全（数据脱敏 + 数据泄露）下的所有策略行增加规则 CRUD 用例**（新增 → 断言出现 → 删除 → 断言消失）；
  2. **账号安全 tab 的「API越权访问检测」增加造流量用例**（建规则 → 造违规流量 → 告警断言）。
- 前置阻塞：Agent 的 scan-ops 无法扫描模板详情页内的 tab（实跑 `Tab 点击失败，跳过`）——它的 tab 导航只会"点菜单进列表页 → 点 tab"，而这两个 tab 在 `auto_strategy_template` 详情页里。用户已选定**方案 a**：改造 scan-ops 支持模板详情 tab。
- scan-ops LLM：默认 kimi provider = `k3[1m]`（agent.env 已配 `ANTHROPIC_MODEL_KIMI`），无需额外指定。

## 目标

1. scan-ops 支持「模板详情页 tab」导航，两个数据安全 tab 能扫通；
2. 数据脱敏/数据泄露全部策略行实现规则 CRUD 闭环用例（config 驱动）；
3. API越权访问检测实现触发类用例（建规则 + 造流量 + 告警断言），排在账号安全路线最后。

## 阶段 0：scan-ops 改造——详情页 tab 导航 + 页面类型化提示词（方案 a+b 结合，用户定）

设计：a（修导航）与 b（定向探查）结合——探查能力以「页面类型化提示词 + 引导式多趟扫描」内建进 scan-ops，手写 dump 只兜底。

- `demo-apps/aisecgw-demo/config/protection-setting/protection-setting.config.json`：`inner-data-masking`、`inner-data-leakage` 两个 testCase 增加 `"templateName": "auto_strategy_template"` 与 `"scanProfile": "ruleTableCrud"`（均为可选字段，其他 target 不受影响）。
- `agent/recorder/scan-ops.spec.ts`：
  - `ScanTarget` 透传 `templateName?: string` 与 `scanProfile?: string`；
  - tab 导航段：`templateName` 存在时，进策略模板列表后先搜索模板名 → 点行内「策略设置」→ 等详情标题，再点 tab（向后兼容：无 templateName 走原逻辑）；
  - 识别段：把 `scanProfile` 传给提示词模块；`ruleTableCrud` 时追加引导式交互趟（见下）。
- 新增 `agent/utils/template-detail.ts`：agent 自包含的"按名打开模板详情"小工具（搜索框输入 → 行内「策略设置」链接 → 详情标题可见），选择器参考 demo-apps `strategy-template.ops.ts` 的 `openTemplateSettingsByName`，不跨目录 import（agent 是通用工具，不依赖 demo 产物）。
- `agent/prompt/scan-ops/scan-ops.prompt.ts` 页面类型化：
  - `buildScanOpsPrompt(dom, className, profile?)`：profile 注册表，默认 `basic`（现状不变）；新增 `ruleTableCrud`（策略规则表页：追加识别 添加规则按钮/规则表格/行内操作链接（设置/编辑/删除）/设置抽屉入口，允许生成 openRowSettingsDrawer(rowName)、clickAddRule 等 ops——放开现提示词"不要生成表格行操作/弹窗处理"的限制，仅限该 profile）；
  - 新增 `drawerCrud`（抽屉内：识别 添加按钮/规则表/行操作）；新增 `ruleForm`（添加规则弹窗：抽取表单字段结构，输出 formFields 摘要 JSON）。
- 引导式多趟扫描（仅 `ruleTableCrud`）：
  1. 顶层 DOM → `ruleTableCrud` prompt → 合并 page/ops（现逻辑）；
  2. 点首行「设置」开抽屉 → 抽屉 DOM → `drawerCrud` prompt → 合并抽屉相关 ops；
  3. 点「添加」开弹窗 → 弹窗 DOM → `ruleForm` prompt → 表单字段摘要落 `logs/scan-ops-form-<pageKey>.json`（不提交，取消关闭）；
  4. 每趟失败仅记日志并继续下一趟（交互趟是增强，不让单趟失败拖死整个扫描）。
- 验证（默认 kimi=k3[1m]，不加 `--llm-provider`）：
  - `npm run agent -- scan-ops -t inner-data-masking --demo-root demo-apps/aisecgw-demo`
  - `npm run agent -- scan-ops -t inner-data-leakage --demo-root demo-apps/aisecgw-demo`
- 生成物留在工作区人工 review（CLAUDE.md：Agent 生成文件不自动提交）；表单摘要 JSON 人工确认后作为 config `ruleForm` 的事实来源。

## 阶段 1：补充结构探查（只读 dump，兜底 scan-ops 抽不到的部分）

- 数据脱敏/数据泄露 tab：以阶段 0 多趟扫描产物（page/ops + `logs/scan-ops-form-*.json` 表单摘要）为主；手写只读 dump 仅兜底——交互趟失败或字段不全时补（复用 account-security-tab-discovery 的 dumpStructure，**全量行 dump，不只前 3 行**——上轮漏 2 行的教训）；
- 账号安全 tab → API越权访问检测：手写只读 dump 设置抽屉列头 + 添加规则弹窗表单字段。**不**用 scan-ops 扫账号安全 tab——其 page/ops 已手工补实且稳定，避免合并污染；
- 产出落 `logs/`（gitignored），作为阶段 2/3 配置的事实依据。

## 阶段 2：数据脱敏/数据泄露 CRUD 用例

- 新建 `config/protection-setting/data-masking.config.json`、`data-leakage.config.json`：三段式（_docs/metadata/data），`data.testCases` 逐策略行配置：
  - 必含 `id/name/category`；`category: 'crud'`；
  - `ruleForm`：添加弹窗表单字段（kind: input/textarea/select/multiSelect/radio/switch，复用 API合规 ruleForm 引擎的字段格式），值支持 `{{runId}}` 占位；
  - `drawerColumns`（可选）：列头特殊时覆盖，同账号安全。
- page/ops：在 scan-ops 产物（`inner-data-masking`、`inner-data-leakage` 模块）基础上补 CRUD 方法：
  - `openAddRuleModal` / `createRuleWithForm(fields)` / `deleteRuleByKey(rowKey)` / `drawerRowKeys` 快照 diff 取新行锚点；
  - 表单引擎与删除锚定参考 API合规 `createRuleWithForm` 与 account-security 的 helper（按仓库惯例拷用，不强行抽基类）。
- 路线：改造 `routes/protection-setting/inner-data-masking.route.ts`、`inner-data-leakage.route.ts`（替换占位实现）：
  - 逐行 test.step：快照行 keys → 新增规则 → 断言新行出现（`{{runId}}` 唯一名）→ 删除新行 → 断言消失；
  - 只删自己创建的行，内置规则不动；失败收集 failures，末尾 `expect(failures).toEqual([])`；
  - spec timeout 按行数评估（预计 300s）。

## 阶段 3：API越权访问检测造流量

- `config/protection-setting/account-security.config.json`：`apiOverreachDetection` 用例升级为触发类（category=`trigger`）：
  - `subRuleCreate`：建规则配置（ruleForm 字段，语义按阶段 1 表单 dump 确定）+ `role`（LLM应用卡片「角色」页确保存在的角色名，ops 幂等 ensure，不存在则创建；角色不绑账号——白名单外的一切访问即越权，角色保留复用）；
  - `traffic`：`proxyRequest` 类型，造"越权"请求（角色不在规则白名单的访问）。规则 `prefixPath` 与流量 `path` 用同一 `{{runId}}` 值（`/api/overreach-{{runId}}`），保证前缀与路径一致且逐轮唯一；
  - `auditMarkers`：告警行匹配标记（`API越权访问检测`）。
- ops（account-security.ops.ts）：`prepareOverreachHit`（ensure 角色 → 开关置开 → 建规则（key diff 断言）→ 等 2s 下发 → 发流量，不还原）/ `restoreOverreachCase`（按 key 删规则 + 开关还原），同撞库的 prepare/restore 两段式（告警引擎聚合延迟，还原必须在告警断言后）。
- route（account-security.route.ts）：新增 step 排在**撞库之后**（用户决策：触发类都沉底）；告警断言复用 `expectAbnormalBehaviorAlarm`，**轮询超时 10s 退出**（用户约定：查日志要有超时退出机制，300s→10s）；spec timeout 600s→900s。
- 若阶段 1 发现该风险根本不支持自定义规则（添加入口不存在/只读），降级为结构 smoke + 日志标注，plan 变更需用户确认。

### 阶段 3 实施修订记录（2026-07-22，用户实时指示已确认）

- 阶段 1 探查实证：该行**支持**自定义规则（抽屉有「添加」，弹窗「添加API越权访问检测规则」），不走降级；
  弹窗可见字段=应用资产（必填单选）/规则描述（textarea）/匹配模式（radio 前缀匹配默认）/API 路径前缀（input#prefixPath 必填）/请求方式（select#prefixMethod 必填）/角色白名单（单选）；**「风险等级」恒 display:none 隐藏，不配置**（用户指出卡片无此下拉，探针加可见性过滤后证实）。
- 探针 3 轮失败（选项 class 双形态/重复开合同一下拉/隐藏字段干扰）后按新约定升级 **codegen 真人演示**，
  一次拿全：`select#prefixMethod`、`getByRole('option')`、白名单选项带「图标: check」后缀、角色不绑账号即可。
- 角色语义（用户指示）：新增角色 → 规则白名单配该角色 → 白名单外访问即越权；主体分析绑定非必需（codegen 实证未绑定）。
- 新增 `LLMApplicationPage.ensureRoleFromCard`（幂等建角色）；角色名 `dify_allow` 固定配置、ensure 复用不删。
- 接口真实性（用户指示 2026-07-22：「API越权添加的接口必须真实存在，且从应用卡片接口 tab 拿」）：
  规则 prefixPath/prefixMethod 与 traffic method/path 不再用合成路径，改为哨兵 `$appInterfacePath`/`$appInterfaceMethod`，
  运行时由 `traffic.ops.ts pickDiscoveredInterface` 替换——**优先复用 maf/config/app-interfaces.json**
  （pre-test 路线 discoverAppInterfaces 已从应用卡片「接口」tab 发现落盘；过滤 编辑删除 脏行/{string} 模板/根路径，GET 优先），
  **无可用接口时才现场读应用卡片接口 tab**（用户：「app-interfaces.json 有的话直接用，没有才去获取」）。

## 涉及文件

- 改：`agent/recorder/scan-ops.spec.ts`、`agent/prompt/scan-ops/scan-ops.prompt.ts`；新：`agent/utils/template-detail.ts`
- 改：`demo-apps/aisecgw-demo/config/protection-setting/protection-setting.config.json`
- scan-ops 生成（人工 review 后入库）：`modules/protection-setting/inner-data-masking/*.{page,ops}.ts`、`inner-data-leakage/*.{page,ops}.ts`
- 新：`config/protection-setting/data-masking.config.json`、`data-leakage.config.json`
- 改：`routes/protection-setting/inner-data-masking.route.ts`、`inner-data-leakage.route.ts`（+ 对应 spec timeout）
- 改：`config/protection-setting/account-security.config.json`、`modules/protection-setting/account-security/*.{config,ops}.ts`、`routes/protection-setting/account-security.route.ts`
- 新（只读探查，可随批入库）：`routes/protection-setting/data-security-tabs-discovery.spec.ts`

## 验收标准

1. 阶段 0：两个 target 扫描成功（不再 `Tab 点击失败`），page/ops 合并产物 tsc 通过；
2. 阶段 2：数据脱敏/数据泄露每行 CRUD 闭环实跑通过，内置规则零副作用（行数前后一致）；
3. 阶段 3：API越权规则建成 → 流量发出 → 告警断言（或按降级条款标注）；
4. `npx tsc --noEmit` 通过；涉及路线实跑通过（主路线不加 `--reporter=list`）。

## 回滚

按阶段分别提交，单阶段 `git revert` 即可；阶段 0 对 scan-ops 的改动向后兼容（无 templateName 行为不变），可随时单独回退。
