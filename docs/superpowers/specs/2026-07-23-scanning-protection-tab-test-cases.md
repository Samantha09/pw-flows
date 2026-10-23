# 策略模板详情页 → 扫描防护 tab 测试用例设计

## 问题分析

扫描防护 tab 当前只有 Agent 脚手架占位代码，缺少：

1. 真实 UI 结构（规则表、弹窗字段）；
2. config 驱动的测试数据；
3. page/ops 的 CRUD 方法；
4. route 级编排与断言。

参考数据脱敏/数据泄露 tab 的实现，扫描防护大概率也是「平铺规则表 + 添加/编辑/删除」模式，但具体字段和交互需探查确认。

## 接口与结构设计

### 1. 配置结构

`inner-api-scanning-protection.config.json` 复用仓库统一 config 结构：

```json
{
  "_docs": { "description": "...", "version": "1.0.0" },
  "metadata": {
    "module": "防护设置",
    "moduleKey": "protection-setting",
    "feature": "inner-api-scanning-protection",
    "placeholder": false,
    "templateName": "auto_strategy_template",
    "tabName": "扫描防护"
  },
  "data": {
    "appName": "auto_LLM_server_real",
    "builtInRules": {
      "columns": ["规则名称", "扫描类型", "风险等级", "启用状态", "告警", "操作"],
      "expectedRows": ["SQL 注入", "XSS", "..."]
    },
    "ruleForm": {
      "fields": [
        { "kind": "input", "id": "ruleName", "value": "auto_{{runId}}" },
        { "kind": "select", "id": "scanType", "value": "SQL 注入" },
        { "kind": "select", "id": "riskLevel", "value": "中风险" },
        { "kind": "switch", "id": "enabled", "value": "true" }
      ]
    },
    "testCases": [
      { "id": "editBuiltIn", "action": "edit", "target": "SQL 注入", "fields": [...] },
      { "id": "addCustom", "action": "add", "fields": [...] },
      { "id": "toggleEnable", "action": "toggle", "target": "XSS" }
    ]
  }
}
```

字段说明：

- `appName`：若扫描防护含发送扫描流量断言，归属应用名；
- `builtInRules.columns`：规则表列头硬断言；
- `builtInRules.expectedRows`：初始内置规则名称子串集合，用于 smoke；
- `ruleForm.fields`：添加/编辑弹窗字段，复用全局 ruleForm 引擎；
- `testCases`：逐条 CRUD 动作，`action ∈ {add, edit, delete, toggle}`。

### 2. Page 实体方法

```typescript
export class ProtectionSettingInnerApiScanningProtectionPage {
  // getter：表格、行、添加按钮、搜索框、列头等
  async switchToTab(): Promise<void>;
  async waitForTableLoaded(): Promise<void>;
  async expectColumnsVisible(columns: string[]): Promise<void>;
  async expectRuleRowsVisible(names: string[]): Promise<void>;
  async openAddRuleModal(): Promise<Locator>;
  async openEditRuleModal(ruleName: string): Promise<Locator>;
  async submitModal(modal: Locator): Promise<void>;
  async cancelModal(modal: Locator): Promise<void>;
  async deleteRuleByName(ruleName: string): Promise<void>;
  async toggleRuleEnabled(ruleName: string, enabled: boolean): Promise<boolean>;
  async fillRuleForm(modal: Locator, fields: RuleFormField[]): Promise<void>;
}
```

### 3. Ops 编排

```typescript
export async function openScanningProtectionTab(page: Page): Promise<ProtectionSettingInnerApiScanningProtectionPage>;
export async function smokeScanningProtectionTab(page: Page, config: ScanningProtectionConfig): Promise<void>;
export async function addScanningProtectionRule(page: Page, fields: RuleFormField[]): Promise<string>;
export async function editScanningProtectionRule(page: Page, ruleName: string, fields: RuleFormField[]): Promise<void>;
export async function deleteScanningProtectionRule(page: Page, ruleName: string): Promise<void>;
export async function toggleScanningProtectionRule(page: Page, ruleName: string, enabled: boolean): Promise<void>;
```

### 4. Route 编排

```typescript
export async function runInnerApiScanningProtectionRoute(page: Page): Promise<void> {
    const failures: string[] = [];

    await test.step('进入扫描防护 tab 并结构 smoke', async () => {
        try {
            const tab = await openScanningProtectionTab(page);
            await tab.expectColumnsVisible(config.data.builtInRules.columns);
            await tab.expectRuleRowsVisible(config.data.builtInRules.expectedRows);
        } catch (error) {
            failures.push(`结构 smoke：${String(error).slice(0, 200)}`);
        }
    });

    for (const testCase of config.data.testCases) {
        await test.step(`[${testCase.id}] ${testCase.action}`, async () => {
            try {
                await executeScanningProtectionCase(page, testCase);
            } catch (error) {
                failures.push(`${testCase.id}：${String(error).slice(0, 200)}`);
                await page.keyboard.press('Escape').catch(() => undefined);
            }
        });
    }

    await test.step('结果统一断言', async () => {
        expect(failures, `扫描防护用例失败：${failures.join('、')}`).toEqual([]);
    });
}
```

## 错误处理

- 弹窗打开失败：截图、按 Escape 关闭可能残留的弹窗，继续；
- 表单填写失败：取消弹窗，记录失败；
- 提交后表格未刷新：等待表格加载完成，超时则失败；
- 还原失败（删除自定义规则失败/内置规则未恢复）：记日志标注「需人工检查」，不掩盖主错误。

## 测试策略

1. **结构 smoke**：列头与初始内置规则行可见；
2. **编辑内置规则**：修改风险等级或启用状态，提交后断言行文本变化，测试后恢复；
3. **新增自定义规则**：填写弹窗 → 提交 → 断言表格新增行 → 测试后删除；
4. **删除自定义规则**：新增后删除，断言行消失；
5. **启用切换**：切换内置规则启用状态，记录原值并恢复；
6. 若扫描防护含触发类规则（如发送扫描流量），按 CLAUDE.md 第 8 节 prepare/restore + 批量后置断言。

## 依赖

- `auto_strategy_template` 模板存在（pre-test 确保）；
- 如需要真实接口，`app-interfaces.json` 中 `auto_LLM_server_real` 分组有可用接口；
- 全局 ruleForm 引擎（input/select/multiSelect/switch/radio）。

## 输出产物

- `docs/superpowers/plans/2026-07-23-scanning-protection-tab-test-cases.md`
- `docs/superpowers/specs/2026-07-23-scanning-protection-tab-test-cases.md`
- `logs/inner-api-scanning-protection-discovery.json`（探查产物）
- 改动的源码文件见 plan「涉及文件」。
