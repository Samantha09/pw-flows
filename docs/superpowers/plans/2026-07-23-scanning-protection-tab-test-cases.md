# 策略模板详情页 → 扫描防护 tab 测试用例

## 背景

`demo-apps/aisecgw-demo/modules/protection-setting/inner-api-scanning-protection/` 目前为 Agent 脚手架生成的占位实现：

- `inner-api-scanning-protection.page.ts` 只有 `navigateViaMenu` 和 `expectLoaded` 占位；
- `inner-api-scanning-protection.ops.ts` 只有空壳函数；
- `inner-api-scanning-protection.route.ts` 只进入页面；
- 没有对应 JSON config；
- 没有测试路线实质逻辑。

同目录下 `inner-data-masking`、`inner-data-leakage` 已跑通「结构 smoke → CRUD → 还原」的 config 驱动模式。扫描防护 tab 应遵循同一范式。

## 目标

为策略模板详情页「扫描防护」tab 补齐测试用例：

1. **结构 smoke**：tab 可切换、规则表加载、列头正确；
2. **CRUD**：内置规则可编辑/删除/启用切换，自定义规则可新增（字段由弹窗 dump 确定）；
3. **还原**：编辑/删除/新增的子规则在测试后恢复或清理，不影响后续用例；
4. 与数据脱敏/数据泄露/API合规等 tab 保持一致的 config 驱动、ops 编排、route 断言风格。

## 关键约束

- **真实接口优先**：如规则涉及 API 路径前缀，必须从 `demo-apps/aisecgw-demo/config/app-interfaces.json` 取真实已发现接口；
- **等 2s 再发流量**（若扫描防护含触发类规则）：规则下发延迟；
- **新字段集必过回放探针**：弹窗字段确定后，先跑 30s「开弹窗 → 填写 → 提交 → 删除」探针，再进路线；
- **失败收集统一断言**：每个子步骤失败进 `failures` 数组，路线末尾 `expect(failures).toEqual([])`。

## 阶段 0：表单结构发现（一次性探查）

### 0.1 目标

明确扫描防护 tab 的 UI 结构：

- 规则表列头（如 规则名称/扫描类型/启用状态/告警/操作 等）；
- 是否有「添加」按钮及弹窗字段；
- 内置规则行是否有「编辑/删除」操作；
- 弹窗字段类型（input/select/multiSelect/switch 等）、id、是否 disabled/readonly；
- 是否涉及接口路径、敏感数据标签等需要真实数据的字段。

### 0.2 探查方法

沿用 `docs/lessons/form-discovery-methodology.md`：

1. **scan-ops 扫描**：复用 `scan-ops` 扫描策略模板详情页「扫描防护」tab，产出基础 getter；
2. **人工 review**：清理误合并项（如固定列副本、非当前 tab 元素）；
3. **弹窗 dump**：进入添加/编辑弹窗，dump 字段结构、选项、footer 按钮；
4. **codegen 兜底**：3 次自研搞不定的复杂交互，请用户 codegen 演示。

产物写入 `logs/inner-api-scanning-protection-discovery.json`。

### 0.3 决策

根据探查结果决定：

- 若为「平铺规则表 + 添加/编辑/删除」（类似数据脱敏）：走 page CRUD + config 驱动；
- 若为「风险行 + 设置抽屉」（类似账号安全）：走 drawer 模式；
- 若某类规则产品侧不支持测试触发：标记 skip 并说明原因。

## 阶段 1：配置层（config JSON + TypeScript 包装）

新建 `demo-apps/aisecgw-demo/config/protection-setting/inner-api-scanning-protection.config.json`：

- `metadata`：module / feature / templateName / tabName；
- `data.appName`：流量归属应用（如需发流量）；
- `data.builtInRules`：内置规则结构断言（列头、初始行数、规则名称子串）；
- `data.ruleForm`：添加/编辑弹窗字段集（复用全局 ruleForm 引擎格式）；
- `data.testCases`：逐条 CRUD 用例（编辑内置规则、新增自定义规则、删除后还原等）。

同步新建 `modules/protection-setting/inner-api-scanning-protection/inner-api-scanning-protection.config.ts` 加载 JSON 并导出常量与类型。

## 阶段 2：页面实体与 ops

改造 `inner-api-scanning-protection.page.ts`：

1. 基于 scan-ops 产物 + 人工 review 补齐 getter；
2. 新增 `switchToTab`、`waitForTableLoaded`、`expectColumnsVisible`；
3. 新增「添加/编辑/删除/启用切换」等方法；
4. 如需要，从 `inner-api-compliance-testing.page.ts` 拷贝表单引擎到本模块。

改造 `inner-api-scanning-protection.ops.ts`：

1. `openScanningProtectionTab(page)`：进入策略模板详情 → 切扫描防护 tab；
2. `smokeScanningProtectionTab(page)`：列头、规则行可见性断言；
3. `addScanningProtectionRule(page, fields)`：点击添加 → 填表单 → 提交 → 断言新增行出现；
4. `editScanningProtectionRule(page, ruleName, fields)`：点击编辑 → 改字段 → 提交 → 断言更新；
5. `deleteScanningProtectionRule(page, ruleName)`：删除规则并在测试后还原（如为内置规则，删除后测试结束需恢复）；
6. `toggleScanningProtectionRule(page, ruleName, enabled)`：切换启用状态并记录原值。

## 阶段 3：路线接入

改造 `inner-api-scanning-protection.route.ts`：

1. `test.step('进入扫描防护 tab 并结构 smoke')`；
2. 遍历 config `data.testCases`：
   - 每个用例一个 `test.step`；
   - 失败 catch 收集进 `failures`；
   - 成功/还原后记录日志；
3. 若含触发类规则（发送扫描流量并断言审计/告警），统一按 CLAUDE.md 第 8 节批量后置断言；
4. 末尾 `expect(failures).toEqual([])` 统一硬断言。

`inner-api-scanning-protection.spec.ts` 只负责 `test(...)` 调用与超时配置。

## 阶段 4：回放探针与验证

1. 对阶段 1 确定的弹窗字段集，跑 30s「开弹窗 → 填写 → 提交 → 删除」回放探针；
2. `npx tsc --noEmit` 通过；
3. 实跑 `npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/inner-api-scanning-protection.spec.ts --workers=1`；
4. 失败则定位根因，回写 `docs/lessons/account-security-trigger-cases.md` 或新建 lessons。

## 涉及文件

- 新：`docs/superpowers/plans/2026-07-23-scanning-protection-tab-test-cases.md`、本 specs
- 新：`demo-apps/aisecgw-demo/config/protection-setting/inner-api-scanning-protection.config.json`
- 新/改：`modules/protection-setting/inner-api-scanning-protection/inner-api-scanning-protection.{config,page,ops}.ts`
- 改：`modules/protection-setting/inner-api-scanning-protection/inner-api-scanning-protection.mock.ts`（补充真实 mock）
- 改：`routes/protection-setting/inner-api-scanning-protection.route.ts`、`inner-api-scanning-protection.spec.ts`
- 新：`routes/protection-setting/inner-api-scanning-protection-discovery.spec.ts`（探查用，可随批入库）

## 验收标准

1. 阶段 0 产出扫描防护 tab 结构 dump；
2. 配置 JSON 与类型定义覆盖所有测试用例输入；
3. page/ops 支持添加、编辑、删除、启用切换、列头断言；
4. 路线实跑失败列表为空（skip 用例除外）；
5. `npx tsc --noEmit` 通过；
6. 主路线 `npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/inner-api-scanning-protection.spec.ts --workers=1` 通过（不加 `--reporter=list`）。

## 回滚

全部改动为新增/单路线改造，`git revert` 对应提交即可；不影响已稳定的账号安全、数据安全等路线。
