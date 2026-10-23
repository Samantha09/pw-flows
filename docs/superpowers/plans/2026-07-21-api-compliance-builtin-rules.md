# API合规 其它内置模板规则创建测试用例

## 背景

API合规 子路线当前只对主模板（API参数合规性检测）和明文密码做了真正的规则创建；其余 12 个内置模板只做 smoke（打开添加弹窗即取消），没有创建规则，10 个模板连流量配置都没有。

本任务为其余内置模板补齐规则创建用例。**重点只有两个**：

1. 规则能正确添加（CRUD 正确）；
2. 发流量后安全审计「全部」tab 正确产生日志记录（"无风险 放行"也算，**不校验风险命中标记**——命中与否不是本任务目标）。

调研结论：

- 现成范式：`addPlainPasswordApiComplianceRule`（清理 → 创建 → keys diff 取 ruleKey）+ `verifyApiComplianceTemplateHit`（Node fetch 直打代理 + 审计校验）。
- maf 参考代码里只建模了主模板（ruleType 139），其余 12 个内置模板的添加弹窗字段**在仓库中无任何参考**，必须先对运行环境做一次表单结构发现（开弹窗 dump 字段），再配置驱动创建。

已确认决策：

- 审计日志出现做**硬断言**（失败计入 failures，路线末尾统一 `expect(failures).toEqual([])`，与现有 smoke 失败处理一致）。
- **逐模板即时检查**：发流量 → 立即查审计（短超时约 15s）→ 再下一个，失败可精确定位到模板。

## 目标

- 13 个 builtin 模板逐个完成：清理 → 创建规则（ruleKey 非空）→ 开启用/告警开关 → 有 traffic 的模板审计「全部」tab 硬断言出现新记录 → 测后关开关（保留规则）。
- 规则命中/风险标记不校验，仅日志备注。
- 主模板（API参数合规性检测）与明文密码已稳定流程不回退。

## 方案

### 阶段 1：表单结构发现（一次性探查，产出写入 gitignored 的 logs/）

1. `inner-api-compliance-testing.page.ts` 新增 public `readModalFormStructure(): Promise<string>`：抽取现有 private `modalDebugText` 的逻辑，dump 弹窗标题、每个 `.ant-form-item` 的 label、控件类型（input/textarea/select/radio/checkbox/switch）、元素 id、footer 按钮。
2. `inner-api-compliance-testing.ops.ts` 新增 `discoverBuiltinTemplateRuleForms(page, templateName, templates?)`：逐模板 openSettingsDrawer → clickAddRuleButton → readModalFormStructure → dump 抽屉默认规则行文本 → cancelModal → closeDrawer，结果写入 `logs/api-compliance-rule-forms.json`。
3. 新增 `routes/protection-setting/inner-api-compliance-testing-form-discovery.spec.ts`（独立、不入主路线，timeout 300s），运行一次拿到 12 个模板的表单结构。

### 阶段 2：按发现结果补配置（config JSON）

修改 `demo-apps/aisecgw-demo/config/inner-api-compliance-testing.config.json`：

- 每个 builtin 模板新增 `ruleForm` 字段：`{ fields: [{ kind: 'input'|'textarea'|'select'|'multiSelect'|'radio'|'checkbox'|'switch', id?, label?, value?/options? }] }`，value 支持 `{{runId}}` 占位。弹窗无必填项的模板 `ruleForm: { "fields": [] }`（开弹窗直接提交）。
- 为 10 个无 traffic 的模板补 `traffic`；把 `鉴权信息在URL中`、`referer包含敏感信息` 的 404 路径改为已发现真实接口（`/api-compliance-test`）。路径统一取自 `maf/config/app-interfaces.json` 已发现接口，payload 按模板语义尽力构造（如 JWT空加密 带 none-alg token、万能密码 带 `' or '1'='1`），但不调试命中。
- `auditMarkers` 保留模板名，仅用于日志备注，不做断言。

### 阶段 3：通用创建 + 审计日志校验实现

1. `inner-api-compliance-testing.config.ts`：新增 `ApiComplianceRuleFormConfig`/`ApiComplianceRuleFormField` 类型；模板配置加 `ruleForm?`；导出 `API_COMPLIANCE_BUILTIN_TEMPLATES`。
2. `inner-api-compliance-testing.page.ts`：新增 `createRuleWithForm(fields)` —— 开弹窗 → 按 kind 逐字段填（select/multiSelect 复用现有多选标签读写 helper，更名为通用 `getSelectedSelectTags`/`toggleSelectOption`）→ 点标题区收下拉 → submitModal → 等抽屉刷新。`createPlainPasswordRule` 保留不动。
3. `security-audit.page.ts`：新增 `expectAnyRecordInAllLogs(appName, sendTime, options?)` —— 与 `expectActionRecordInAllLogs` 共用轮询逻辑（抽公共私有方法，各传匹配谓词），不限制 actions，「全部」tab 出现该应用、时间不早于 sendTime 的任意记录即返回行文本。
4. `traffic-verify.utils.ts`：抽出 `sendHitCaseTraffic(...)`（现有 verifyApiComplianceTemplateHit 的占位符替换+发送段）；新增 `verifyApiComplianceTrafficLogged(...)`：发流量 → `expectAnyRecordInAllLogs`（timeout 15s）→ 返回 rowText。
5. `inner-api-compliance-testing.ops.ts`：
   - `addApiComplianceBuiltinRule(page, templateName, template)`：drawerRuleKeys 快照 → createRuleWithForm → keys diff 取 ruleKey。
   - `exerciseApiComplianceBuiltinTemplate(page, templateName, template, ctx)`：编排单模板全流程（清理 → 创建 → 开关 → 流量+审计 → 测后关开关），返回 `{ ruleKey, rowText? }`，失败抛错由 route 收集。

### 阶段 4：路线接入

`routes/protection-setting/inner-api-compliance-testing.route.ts`：

- 将「其它内置模板规则层校验」smoke 步骤 + 「其它内置模板真实流量命中校验」循环，替换为逐模板 `exerciseApiComplianceBuiltinTemplate` 循环（覆盖全部 13 个 builtin 模板；明文密码走 generic 编排但保留其专用创建方法）。
- 每模板一个 `test.step`，失败 catch 收集进 `failures`，循环结束统一硬断言。
- 阶段 1 发现不支持创建的模板（弹窗只读/无提交按钮）保留原 smoke 并在日志标注。
- 主模板现有流程不动；`inner-api-compliance-testing.spec.ts` timeout 300s → 900s。

## 涉及文件

- 新：`routes/protection-setting/inner-api-compliance-testing-form-discovery.spec.ts`
- 改：`demo-apps/aisecgw-demo/config/inner-api-compliance-testing.config.json`
- 改：`modules/protection-setting/inner-api-compliance-testing/inner-api-compliance-testing.{config,page,ops}.ts`
- 改：`modules/_shared/pages/security-audit.page.ts`
- 改：`modules/traffic/traffic-verify.utils.ts`
- 改：`routes/protection-setting/inner-api-compliance-testing.route.ts`、`inner-api-compliance-testing.spec.ts`
- 改：`CLAUDE.md`（第 4 节补充 plan/specs 存放目录约定）

## 验收标准

1. 阶段 1 产出 `logs/api-compliance-rule-forms.json`，12 个模板表单结构齐全。
2. 13 个 builtin 模板逐个完成：清理 → 创建规则（ruleKey 非空）→ 开关 → 有 traffic 的模板审计「全部」tab 硬断言出现新记录 → 测后关开关。
3. `npx tsc --noEmit` 通过。
4. `npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/inner-api-compliance-testing.spec.ts --workers=1` 通过（不加 --reporter=list）。
5. `logs/inner-api-compliance-testing.log` 含每个模板的创建/审计日志。

## 回滚

全部改动为新增/单路线改造，`git revert` 对应提交即可；明文密码专用方法保留不动，主模板流程不动，回滚不影响已稳定功能。
