# CLAUDE.md

本文件记录 `pw-flows` 仓库的协作约定，Claude Code 在处理代码、提示词和文档时应遵循。

## 1. 语言约定

- **提示词（prompt）**：全部使用中文编写。
- **代码注释**：全部使用中文。
- **Git 提交信息**：全部使用中文。
- **日志与报错信息**：面向用户/开发者的日志、报错、test.step 名称等使用中文。
- **变量/函数/类名**：使用英文，遵循 TypeScript 命名惯例。

## 2. 代码风格

- TypeScript 严格模式，`target: ES2022`，`module: Node16`。
- 文件名使用 kebab-case，例如 `test-planner.node.ts`。
- Page entity 类名以 `Page` 结尾，例如 `LoginPage`。
- Route 函数命名为 `runXxxRoute`，例如 `runBasicAccessControlRoute`。
- 子路线逻辑放在 `.route.ts`，测试入口放在同目录 `.spec.ts`。
- 优先复用现有 ops 和 page entity，不重新实现已经稳定的业务操作。

## 3. Agent 开发约定

- Agent 生成的源码文件是普通 TypeScript，不依赖 Agent 包运行时。
- 不自动 `git commit` 生成的文件，先生成到工作区供人工 review。
- 默认最大自修复迭代次数为 3。
- LLM Provider 默认通过 `ANTHROPIC_API_KEY` 调用 Claude，模型可通过 `AGENT_LLM_MODEL` 覆盖。

## 4. 开发流程约定

- 所有的开发任务都必须先编写 plan 和 specs，经用户审核确认后才可以开始实现。
- plan 存放在 `docs/superpowers/plans/`，specs 存放在 `docs/superpowers/specs/`，命名统一为 `YYYY-MM-DD-<kebab-case-slug>.md`。
- plan 应包含目标、范围、文件结构、任务分解、验收标准和回滚方案。
- specs 应明确接口、输入输出、错误处理和测试策略。
- 未经用户审核通过的 plan/specs，不得进入编码实现阶段。

## 5. 测试与验证

- 新增/修改代码后运行 `npx tsc --noEmit` 做类型检查。
- Agent 相关测试使用 `npx playwright test agent --workers=1 --reporter=list`。
- 跑主路线测试生成报告时，不要加 `--reporter=list`，以便 `playwright.config.ts` 中的 reporter 数组生效。
- 经验教训沉淀在 `docs/lessons/`（索引见该目录 README.md）：写新用例/新探针前先扫相关篇目；实跑翻车定位根因后回写对应篇目或新篇目并登记索引。

## 6. 失败处理

- 主路线子步骤失败时自动截图、收集日志、向禅道提单，然后继续执行后续步骤。
- 登录和测试前准备失败时直接中止主流程（已提单）。

## 7. 沟通约定

- **有问题及时报告，一起想办法，不要自己埋头干。**
- 遇到无法确定根因的阻塞、需要用户决策、或可能引入较大风险的操作（如重写 git 历史、删除/覆盖他人文件、修改 maf/ 下稳定代码），必须先向用户说明情况并征求意见，再继续执行。
- 报告中应包含：当前现象、已尝试的方案、可能的选项和推荐做法，不要只抛错误信息。

## 8. 测试路线设计规范

本规范总结账号安全、API合规等 trigger/CRUD 路线的实现模式，新增路线应遵循。

### 8.1 路线组织

- 子路线函数命名为 `runXxxRoute`，逻辑放在 `.route.ts`；测试入口为同目录 `.spec.ts`，`spec.ts` 只负责 `test(...)` 调用与超时配置。
- 路线按「结构 smoke → CRUD/阈值调整 → 触发类造流量 → 告警断言 → 还原」顺序编排；触发类用例统一沉底，降低账号锁定等副作用影响。
- 每个风险/模板一个独立 `test.step`，失败收集进 `failures` 数组，路线末尾统一 `expect(failures).toEqual([])` 硬断言。

### 8.2 触发类用例标准范式

触发类用例（开规则 → 造流量 → 断言风险告警）必须拆成 `prepare` + `restore` 两段，由 route 在 `test.step` 中串行调用：

1. **先删除再创建**：进入设置抽屉后，先调用 `deleteAllDrawerRulesExceptBuiltin()` 清理历史测试残留，再新建子规则。
2. **key diff 断言**：创建前后分别快照抽屉 `data-row-key`，差集必须恰好为 1，拿到本次新建规则的 `ruleKey`。
3. **开开关**：总开关、行启用、告警开关全部置开，并记录原值用于还原。
4. **等 2 秒**：策略启用或新建子规则后，必须 `waitForTimeout(2_000)`，待规则下发到网关后再发流量。
5. **发流量**：按 `traffic.type` 发送。proxy 请求优先走真实已发现接口；Dify 登录类流量使用独立 browser context。
   - **失败/弱口令等会触发账号安全策略的场景，优先用 `proxyRequest` 打登录接口 + 假账号**，不要用真实 Dify 账号故意输错密码，避免账号被锁。
   - 需要真实账号上下文的场景（如异地登录成功后的行为）才用 `difyLogin`，且次数要控制。
6. **测完一条马上还原**：发流量后**立即**关闭该风险策略启用按钮与告警开关，总开关还原原值；**本次新建的子规则保留不删**（便于排查与下次复用），下一条用例开始时会由 `deleteAllDrawerRulesExceptBuiltin()` 清理历史残留规则。

**告警/日志断言统一后置**：同一路线下的所有 trigger 用例，必须把「造流量 + 还原」全部执行完后，再统一去风险告警/安全审计页批量断言。单条用例内部不做告警断言。原因：告警引擎存在聚合延迟，批量后置既能给足聚合时间，也避免某条不触发导致后续用例被跳过。

### 8.3 批量断言

- 在 route 末尾用一个独立 `test.step` 遍历所有已成功发流量的用例，统一查询告警/审计记录。
- **总等待时长不超过 10s**：所有流量发完后先 `waitForTimeout(10_000)` 让告警/日志聚合，再用 5s 短超时一次性读取断言；不要把每条用例的轮询超时堆成分钟级。
- 断言条件：应用名、标记子串、时间不早于发送时间；账号维度可选（proxyRequest 常无账号）。
- 安全审计「全部」tab 校验时，要同时匹配风险标记子串，避免同时间邻近记录误命中。

### 8.4 流量构造

- **真实已发现接口优先**：使用 `pickDiscoveredInterface()` 读取 `maf/config/app-interfaces.json` 中已发现接口，优先 GET、过滤脏行/`{string}`/`/`。
- **哨兵替换**：配置中可用 `$appInterfacePath` / `$appInterfaceMethod` 作为占位符，运行时替换为真实接口路径和方法，保证规则前缀与流量路径一致。
- **账号上下文**：账号行为类风险（异地登录、IP异常、多账号公用等）通常需要流量携带账号/会话上下文，优先使用 `difyLogin` 类型；纯 API 类风险可用 `proxyRequest`。
- **失败/弱口令场景用假账号 + proxyRequest**：弱口令登录、撞库等会触发登录失败或账号安全策略的场景，使用代理直接请求登录接口（如 `/signin`）并传入假账号/弱密码，避免消耗或锁定真实 Dify 账号。
- 发送流量后记录 `sendTime`，作为告警轮询的时间起点。

### 8.5 表单引擎与 antd 下拉

- 创建/编辑弹窗字段通过 JSON `ruleForm.fields` 驱动，字段定位优先 `#id`，其次 `label` 匹配 `.ant-form-item`。
- 同一 form-item 内存在多个 select 时，用 `selectIndex` 区分（如 IP异常风险的「敏感数据标签」第一级为普通 select，第二级为 TreeSelect）。
- 级联下拉需先填前置字段；TreeSelect 点复选框选中，收起只能点弹窗标题区，按 Escape 会撤销勾选。
- 下拉遮挡提交按钮时，先点弹窗标题区收起下拉再提交。
- 详细处理七条见 `docs/lessons/antd-select-dropdown-handling.md`。

### 8.6 失败处理

- 主路线子步骤失败时自动截图、收集日志、向禅道提单，然后继续执行后续步骤（与第 6 节一致）。
- 还原段失败只记日志不抛错，避免掩盖主错误；但需在日志中标注「需人工检查」。

### 8.7 已知未命中：数据泄露 trigger 用例

当前产品默认配置下，数据泄露 3 条 trigger 用例（`API响应内容敏感数据泄露`、`文档敏感数据泄露`、`OCR图片敏感数据泄露检测`）虽然能成功建规则并发送流量，但**不会命中风险告警与安全审计日志**，原因如下：

- `API响应内容敏感数据泄露` 风险行的「防护措施」在产品侧被硬编码为纯文本「放行」，不会告警/阻断。
- `文档敏感数据泄露`、`OCR图片敏感数据泄露检测` 依赖真实的文档/图片内容解析，当前测试环境的 mock 上传无法命中。

因此这三条用例在 `inner-data-leakage.route.ts` 中会被记录到 `failures` 并在末尾统一硬断言失败，主路线 `main.route.ts` 通过 `try/catch` 捕获该失败后继续执行，最终测试报告会体现这些失败。**无需为了让它们通过而继续调整代码或产品配置**，只需在报告中保留失败记录即可。
