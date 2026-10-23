# API合规 其它内置模板规则创建用例设计

## 问题分析

1. **表单结构未知**：除主模板（ruleType 139）与明文密码（`#passwordCheckLocation` 多选）外，其余 12 个内置模板的添加弹窗字段在 maf 与 demo-apps 中均无参考实现，必须先对运行环境做一次性表单发现，再配置驱动。
2. **审计校验过强**：现有 `verifyApiComplianceTemplateHit` / `expectActionRecordInAllLogs` 要求行文本匹配风险标记（= 规则命中），本任务只要求"日志产生"，需要弱一档的校验：出现该应用、时间不早于发送时间的任意记录即算通过（"无风险 放行"也算）。
3. **流量覆盖不全**：13 个 builtin 模板中 10 个无 traffic 配置，2 个指向 404 路径（日志可能不产生），需统一改用 `maf/config/app-interfaces.json` 中已发现的真实接口。
4. **编排方式**：逐模板即时检查（用户确认），失败收集后路线末尾统一硬断言（用户确认）。

## 接口设计

### 1. 配置层（inner-api-compliance-testing.config.ts）

```ts
/** 规则表单字段操作。 */
export interface ApiComplianceRuleFormField {
    kind: 'input' | 'textarea' | 'select' | 'multiSelect' | 'radio' | 'checkbox' | 'switch';
    /** 表单控件元素 id（如 passwordCheckLocation），优先于 label 定位。 */
    id?: string;
    /** 表单 label 文本（无 id 时按 label 定位 form-item）。 */
    label?: string;
    /** input/textarea 的值；select 的单选项；radio/checkbox 要点选的项文本。支持 {{runId}}/{{timestamp}} 占位。 */
    value?: string;
    /** multiSelect 的目标选项集合（先反选非目标、再选目标，同明文密码逻辑）。 */
    options?: string[];
}

export interface ApiComplianceRuleFormConfig {
    fields: ApiComplianceRuleFormField[];
}

// ApiComplianceTemplateConfig 增加：
//   ruleForm?: ApiComplianceRuleFormConfig;

/** 全部 builtin 模板运行时配置（含 ruleForm/traffic）。 */
export const API_COMPLIANCE_BUILTIN_TEMPLATES: ApiComplianceRuntimeTemplateConfig[];
```

### 2. 页面对象（inner-api-compliance-testing.page.ts）

```ts
/** 发现用：dump 当前规则弹窗结构（标题/form-item label/控件类型/元素 id/footer 按钮）。 */
async readModalFormStructure(): Promise<string>;

/** 通用规则创建：按配置逐字段操作后提交。 */
async createRuleWithForm(fields: ApiComplianceRuleFormField[]): Promise<void>;
```

- `createRuleWithForm` 流程：`clickAddRuleInDrawer` → 逐字段按 kind 处理 → 点弹窗标题区收起下拉 → `submitModal` → 等抽屉 spinner 消失。
- 多选标签读写复用现有 `getSelectedPasswordLocations`/`togglePasswordLocation`，更名为通用 `getSelectedSelectTags(select)`/`toggleSelectOption(dropdown, optionText)`，`createPlainPasswordRule` 同步改用新名（行为不变）。
- 字段定位优先级：`#id` → label 所在 `.ant-form-item`。value 在 ops 层完成 `{{runId}}` 占位替换后传入。

### 3. 安全审计（security-audit.page.ts）

```ts
/** 「全部」tab：轮询断言存在「应用 + 请求时间不早于 sendTime」的任意记录（不限措施/风险）。返回命中行文本。 */
async expectAnyRecordInAllLogs(
    appName: string,
    sendTime: RecordedSendTime,
    options?: { timeout?: number }
): Promise<string>;
```

- 抽取 `expectActionRecordInAllLogs` 的轮询核心为私有方法 `pollAllLogsForRow(appName, sendTime, match: (rowText: string) => boolean, options)`，两个 public 方法各传谓词，行为不变。

### 4. 流量工具（traffic-verify.utils.ts）

```ts
/** 发送 hitCase 配置的流量（占位符替换后按 type 分发）。返回结果含 sendTime/responseStatus。 */
export async function sendHitCaseTraffic(
    page: Page,
    proxyBaseUrl: string,
    hitCase: ApiComplianceTrafficConfig,
    context: { runId: string },
    label?: string
): Promise<{ sendTime: RecordedSendTime; responseStatus: number }>;

/** 发流量 + 断言审计「全部」tab 出现该应用新记录（不校验风险标记）。返回行文本。 */
export async function verifyApiComplianceTrafficLogged(
    page: Page,
    appName: string,
    proxyBaseUrl: string,
    hitCase: ApiComplianceTrafficConfig,
    context: { runId: string },
    label?: string
): Promise<string>;
```

- `verifyApiComplianceTemplateHit` 改为复用 `sendHitCaseTraffic`，行为不变。
- `verifyApiComplianceTrafficLogged` 审计超时 15s；命中标记仅 console.log 备注，不断言。

### 5. ops 编排（inner-api-compliance-testing.ops.ts）

```ts
/** 通用：为指定 builtin 模板创建规则，返回新规则 ruleKey（drawerRuleKeys diff）。 */
export async function addApiComplianceBuiltinRule(
    page: Page,
    templateName: string,
    template: ApiComplianceRuntimeTemplateConfig
): Promise<{ page: StrategyTemplateApiCompliancePage; builtinName: string; ruleKey: string }>;

/** 单模板全流程：清理 → 创建 → 开启用/告警 → （有 traffic）发流量+审计硬断言 → 测后关开关。 */
export async function exerciseApiComplianceBuiltinTemplate(
    page: Page,
    templateName: string,
    template: ApiComplianceRuntimeTemplateConfig,
    ctx: { appName: string; proxyBaseUrl: string; runId: string }
): Promise<{ ruleKey: string; rowText?: string }>;

/** 发现用：dump 各模板添加弹窗结构到 logs/api-compliance-rule-forms.json。 */
export async function discoverBuiltinTemplateRuleForms(
    page: Page,
    templateName: string,
    templates?: readonly string[]
): Promise<Record<string, string>>;
```

### 6. 路线（inner-api-compliance-testing.route.ts）

- 替换 smoke 步骤与命中校验循环为：

```ts
const failures: string[] = [];
for (const template of API_COMPLIANCE_BUILTIN_TEMPLATES) {
    await test.step(`[${template.name}] 清理/创建/开关/流量/审计`, async () => {
        try {
            const { ruleKey, rowText } = await exerciseApiComplianceBuiltinTemplate(page, templateName, template, { appName, proxyBaseUrl, runId });
            log(template.name, `规则创建成功 key：${ruleKey}${rowText ? `；审计记录：${rowText.slice(0, 120)}` : ''}`);
        } catch (error) {
            log(template.name, `用例失败：${String(error).slice(0, 200)}`);
            failures.push(template.name);
        }
    });
}
await test.step('内置模板用例结果断言', async () => {
    expect(failures, `以下模板用例失败：${failures.join('、')}`).toEqual([]);
});
```

- 明文密码：`exerciseApiComplianceBuiltinTemplate` 内部对 `template.id === 'plainPassword'` 走 `createPlainPasswordRule`（已稳定），其余走 `createRuleWithForm`。
- 主模板（API参数合规性检测）现有步骤完全不动。

## 错误处理

- 单模板任一步失败：catch → 记 `failures` → 尝试关抽屉/关开关恢复现场 → 继续下一模板；路线末尾统一断言。
- 审计日志未出现（15s 超时）：按用户决策为硬失败，计入 failures。
- 规则命中标记不匹配：不校验、不失败，仅日志备注。
- 发现阶段确认不支持创建的模板：保留原 smoke，日志标注「不支持创建，仅 smoke」。

## 测试策略

1. 阶段 1 发现 spec 单独运行一次：`npx playwright test inner-api-compliance-testing-form-discovery --workers=1`，产出 `logs/api-compliance-rule-forms.json`，据此手写 config。
2. `npx tsc --noEmit`。
3. 主路线验证：`npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/inner-api-compliance-testing.spec.ts --workers=1`（不加 --reporter=list）。
4. 检查 `logs/inner-api-compliance-testing.log` 与 `reporting/output/index.html` 中各模板步骤。
