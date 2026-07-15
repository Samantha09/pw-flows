# LangGraph Agent 自动化 E2E 测试设计方案

> 状态：待审阅  
> 日期：2026-07-15  
> 作者：Claude Code + User  

## 1. 背景与目标

当前 `pw-flows` 已经沉淀了完整的 Playwright E2E 框架：page entity、ops、route、JSON 驱动配置、reporting。但新增测试仍然依赖人工编写 page/spec/route。

**最终目标**：只给 `login.env`，Agent 自动完成登录、探索应用、生成 page entity、生成测试用例与路线、运行测试、根据失败自修复，直至测试通过，**全程无需人工干预**。

**MVP 目标（方案 B）**：Agent 优先复用现有 ops/pages 工具箱；遇到没有 page entity 的新页面时，启动子 Agent 自动读 DOM 生成 `.page.ts`，然后自动生成 route/spec 并跑通。

## 2. 设计原则

1. **复用优先**：不重新发明已经稳定的 `addApp`、`addTemplate`、`sendTraffic` 等 ops。
2. **可插拔 LLM**：LLM provider 抽象成接口，默认可用 Claude API，后续可换 OpenAI/本地模型。
3. **多 Agent 编排**：每个子 Agent 只负责一个明确阶段，通过 LangGraph 状态机串联。
4. **文件即产物**：生成的 page/route/spec 都是普通 TypeScript 源文件，和人工写的代码风格一致，便于后续维护。
5. **可观测**：每个 Agent 步骤记录 reasoning、生成的代码、测试结果、截图，方便人工复盘。

## 3. 总体架构

```mermaid
stateDiagram-v2
    [*] --> Supervisor: 输入 goal + login.env
    Supervisor --> SitemapExplorer: 登录并探索应用
    SitemapExplorer --> PageMiner: 发现无 page entity 的页面
    PageMiner --> PageMiner: 继续探索其他未知页
    PageMiner --> TestPlanner: 所有相关 page 已就绪
    SitemapExplorer --> TestPlanner: 页面都已存在 entity
    TestPlanner --> RouteCoder: 输出测试计划
    RouteCoder --> TestRunner: 生成 route/spec/page
    TestRunner --> [*]: 测试通过
    TestRunner --> Debugger: 失败
    Debugger --> RouteCoder: 修复代码（改 selector/步骤）
    Debugger --> PageMiner: 发现新页面/元素缺失
    Debugger --> [*]: 超过最大迭代次数仍失败
```

### 3.1 节点职责

| 节点 | 职责 |
|---|---|
| **Supervisor** | 解析用户目标，维护全局状态，决定下一跳节点 |
| **SitemapExplorer** | 登录后遍历菜单/链接，输出「页面名称 → URL → 是否存在 page entity」映射 |
| **PageMiner** | 对未知页面打开 URL，提取 DOM 信息，生成 `*.page.ts` 文件 |
| **TestPlanner** | 根据目标、可用 page/ops，输出结构化测试计划（step 列表） |
| **RouteCoder** | 把测试计划转成 `*.route.ts` + `*.spec.ts`，必要时更新 JSON 配置 |
| **TestRunner** | 执行 `npx playwright test ...`，解析 exit code、错误、截图 |
| **Debugger** | 根据失败日志决定修复方向：改 selector、加等待、补充 page、回退重试 |

## 4. 核心组件

### 4.1 全局状态（LangGraph State）

```ts
interface AgentState {
  goal: string;                         // 自然语言目标
  env: LoginEnv;                        // login.env 解析结果
  iteration: number;                    // 当前自修复轮数
  sitemap: PageInfo[];                  // 应用页面地图
  availableOps: OpInfo[];               // 可用 ops 工具列表
  generatedPages: GeneratedFile[];      // 已生成的 page entity
  generatedRoutes: GeneratedFile[];     // 已生成的 route
  generatedSpecs: GeneratedFile[];      // 已生成的 spec
  testResults: TestResult[];            // 每次运行结果
  currentPlan: TestPlan | null;         // 当前测试计划
  pendingFixes: PendingFix[];           // Debugger 提出的待修复项
  finalReport: string;                  // 最终报告
}
```

### 4.2 工具注册表（Tool Registry）

把现有 `ops` 和 `pages` 暴露成 Agent 可调用的 tools，每个 tool 包含：

- `name`：函数名
- `description`：Agent 能看懂的用途
- `inputSchema`：Zod schema 或 JSON Schema
- `handler`：实际调用函数

示例工具：

```ts
{
  name: 'addBasicAccessControlRule',
  description: '在指定策略模板下添加一条基础访问控制规则',
  inputSchema: z.object({ templateName: z.string(), rule: z.object({...}) }),
  handler: addBasicAccessControlRule,
}
```

工具分为两类：
- **Page tools**：返回 page entity 实例的方法调用（如 `loginPage.fillUsername()`）
- **Ops tools**：高阶业务操作（如 `addApp`、`sendTraffic`）

### 4.3 LLM Provider 抽象

```ts
interface LLMProvider {
  chat(messages: Message[], options?: Options): Promise<string>;
  chatWithTools(messages: Message[], tools: Tool[]): Promise<ToolCall[]>;
  vision?(imageBase64: string, prompt: string): Promise<string>;
}
```

默认实现 `ClaudeProvider`，通过环境变量 `ANTHROPIC_API_KEY` 调用。未来可添加 `OpenAIProvider`、`OllamaProvider` 等。

### 4.4 PageMiner DOM 提取策略

1. 打开目标 URL，等待 `networkidle`。
2. 注入浏览器脚本收集：
   - 页面标题、URL
   - 所有可交互元素：button、link、input、select、tab 等
   - 每个元素的 `role`、`aria-label`、`placeholder`、`text`、`class`、`data-testid` 等
   - Ant Design 组件特殊 class（`.ant-tabs-tab`, `.ant-btn`, `.ant-input` 等）
3. 对长列表/表格只取表头 + 前 3 行样本。
4. 将结构化 DOM 信息 + 截图（可选）喂给 LLM，要求生成 TypeScript page class。
5. 输出到 `maf/modules/<domain>/pages/<kebab-case>.page.ts`。

### 4.5 RouteCoder 代码生成

RouteCoder 接收 `TestPlan`（step 数组），每个 step 形如：

```ts
interface PlanStep {
  actor: 'page' | 'ops' | 'assertion' | 'traffic';
  target: string;        // page/ops 名称
  action: string;        // 方法名
  args: Record<string, unknown>;
  reason: string;        // 为什么做这一步
}
```

生成代码时遵循现有约定：
- route 文件：`maf/routes/<domain>/<name>.route.ts`
- spec 文件：`maf/routes/<domain>/<name>.spec.ts`
- 使用 `test.step` 包裹每个业务步骤
- 优先调用 ops，次之 page 方法
- 对断言使用 `expect`
- 对流量测试使用 `sendTraffic`

### 4.6 TestRunner

TestRunner 通过 `child_process.spawn` 执行：

```bash
npx playwright test <spec-path> --workers=1 --reporter=list
```

解析：
- exit code
- stdout/stderr 中的失败用例、错误堆栈
- `test-results/` 下的截图、trace、error-context.md

结果写入 `AgentState.testResults`，供 Debugger 使用。

### 4.7 Debugger

Debugger 输入：
- 失败的 route/spec/page 代码
- Playwright 错误信息
- 失败截图（base64）

输出 `PendingFix`：

```ts
interface PendingFix {
  filePath: string;
  type: 'selector' | 'wait' | 'step' | 'newPage' | 'config';
  description: string;
  suggestedPatch: string;   // unified diff 或直接替换代码
}
```

修复优先级：
1. `selector`：DOM 元素 locator 失效，用 PageMiner 重新读取。
2. `wait`：元素未就绪，增加 `expect(...).toBeVisible()` 或 `waitForTimeout`。
3. `step`：步骤顺序/参数错误，修改 route。
4. `newPage`：执行过程中出现未识别页面，回退到 PageMiner。
5. `config`：JSON 配置值不可用，调整测试数据。

## 5. 数据流与错误处理

### 5.1 主循环

1. Supervisor 读取 `login.env`，构建初始状态。
2. SitemapExplorer 登录并产出 `sitemap`。
3. 对目标相关的未知页面，PageMiner 并行生成 page entity。
4. TestPlanner 根据 `goal + sitemap + availableOps` 产出 `TestPlan`。
5. RouteCoder 生成 route/spec/配置。
6. TestRunner 执行测试。
7. 若通过 → Supervisor 生成 `finalReport`，结束。
8. 若失败 → Debugger 分析并产出 `PendingFix`。
9. 若 `iteration < MAX_ITERATIONS`：应用修复，回到步骤 5/6；否则结束并报告失败。

### 5.2 错误处理策略

- **可恢复错误**（selector 失效、网络慢、元素未出现）：进入 Debugger 修复循环。
- **不可恢复错误**（登录失败、目标页面 404、LLM API 不可用）：立即终止，写入 `finalReport`。
- **超时**：每个 LangGraph 节点设置超时，避免单步卡死。
- **状态回滚**：每次迭代前对生成的文件做 git stash/commit，修复失败可回滚到上一轮。
- **最大迭代次数**：默认 3 轮，可在配置中调整。

## 6. Agent 自身的测试策略

Agent 本身也需要被验证：

1. **单元测试**：对 PageMiner DOM→page 生成、RouteCoder plan→code 转换做快照测试。
2. **工具调用测试**：验证 Tool Registry 能正确调用 ops/pages。
3. **集成测试**：给定一个已知目标（如「为登录功能生成 page 和 spec」），验证 Agent 能在限定步数内生成可编译、可运行的代码。
4. **Mock LLM**：测试时注入固定响应的 `MockLLMProvider`，避免真实 API 费用和不确定性。

## 7. 实现阶段（按步骤推进）

### Phase 1：基础设施

1. 安装依赖：`@langchain/langgraph`、`@langchain/core`、`zod`、Anthropic SDK。
2. 创建 `maf/agent/` 目录：
   - `state.ts`：全局状态类型
   - `llm/`：LLM provider 抽象 + Claude 实现
   - `tools/`：Tool Registry + ops/page 工具化
   - `nodes/`：Supervisor、SitemapExplorer、PageMiner、TestPlanner、RouteCoder、TestRunner、Debugger
   - `utils/`：文件写入、git 快照、prompt 模板
3. 实现 LLM provider 抽象和 prompt 模板。

### Phase 2：工具化现有框架

1. 扫描 `maf/modules/*/*.ops.ts` 和 `maf/modules/_shared/pages/*.page.ts`，生成 `availableOps` 列表。
2. 把常用 ops 注册为 tools（`addApp`、`addTemplate`、`addBasicAccessControlRule`、`sendTraffic` 等）。
3. 扫描现有 page entity，生成「页面 → 实体文件」映射。

### Phase 3：SitemapExplorer + PageMiner

1. 实现登录、菜单遍历、URL 去重。
2. 实现 DOM 信息提取脚本。
3. 实现 LLM-based page entity 生成。
4. 对 1-2 个已知页面做验证，确保生成的 page class 可编译。

### Phase 4：TestPlanner + RouteCoder

1. 定义 `TestPlan` schema。
2. 实现基于 LLM 的测试计划生成。
3. 实现 route/spec 代码模板。
4. 用现有简单目标（如「为登录功能生成 spec」）验证。

### Phase 5：TestRunner + Debugger

1. 实现 Playwright 子进程执行和结果解析。
2. 实现错误分类（selector/wait/step/newPage/config）。
3. 实现基于 LLM 的修复建议生成。
4. 实现修复应用和循环。

### Phase 6：端到端 MVP

1. 给定一个明确目标，如「为基础访问控制条件组合中任意一个非 skip 条件生成并跑通流量触发路线」。
2. 让 Agent 完整跑通一次，记录问题并修复。
3. 补充单元测试和文档。

### Phase 7：扩展

1. 支持 vision（截图辅助 PageMiner）。
2. 支持更复杂的自然语言目标。
3. 支持自动发现新 ops 并注册工具。
4. 与现有 reporting/ZenTao 集成，自动记录 Agent 轨迹和失败 bug。

## 8. 风险与待决策项

### 风险

1. **LLM 幻觉**：生成的 selector 或步骤可能与实际 UI 不符，需要 Debugger 循环兜底。
2. **Token 成本**：多轮 Agent + DOM 大 prompt 可能很贵，需对 DOM 做精简。
3. **状态爆炸**：LangGraph state 会越来越大，需要定期清理历史。
4. **安全性**：Agent 会执行 `npx playwright test` 和写文件，需在沙箱/受控环境运行。

### 待决策

1. LLM provider 默认用哪家？（建议先用 Claude API，因为当前环境已对接 Claude Code。）
2. 是否允许 Agent 自动 `git commit` 生成的代码？（建议先生成到工作区，最终由人工 review 后 commit。）
3. 是否允许 Agent 调用 `page.evaluate` 执行任意浏览器脚本？（建议只允许白名单内的 DOM 查询脚本。）
4. 最大自修复迭代次数默认多少？（建议 3 次。）

## 9. 产物目录（建议）

```
maf/agent/
├── index.ts                 # 入口：接受 goal + env，启动 LangGraph
├── state.ts                 # AgentState 类型
├── graph.ts                 # LangGraph 状态机组装
├── llm/
│   ├── provider.ts          # LLMProvider 接口
│   ├── claude.provider.ts   # Claude 实现
│   └── mock.provider.ts     # 测试用 mock
├── tools/
│   ├── registry.ts          # Tool Registry
│   ├── ops.tools.ts         # ops 工具列表
│   └── page.tools.ts        # page entity 工具列表
├── nodes/
│   ├── supervisor.node.ts
│   ├── sitemap-explorer.node.ts
│   ├── page-miner.node.ts
│   ├── test-planner.node.ts
│   ├── route-coder.node.ts
│   ├── test-runner.node.ts
│   └── debugger.node.ts
└── utils/
    ├── file-writer.ts
    ├── git-snapshot.ts
    ├── dom-extractor.ts
    └── prompts.ts
```

---

**下一步**：审阅通过后，用 `writing-plans` skill 把 Phase 1-3 拆成可执行的 implementation plan。