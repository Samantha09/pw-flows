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

## 4. 测试与验证

- 新增/修改代码后运行 `npx tsc --noEmit` 做类型检查。
- Agent 相关测试使用 `npx playwright test agent --workers=1 --reporter=list`。
- 跑主路线测试生成报告时，不要加 `--reporter=list`，以便 `playwright.config.ts` 中的 reporter 数组生效。

## 5. 失败处理

- 主路线子步骤失败时自动截图、收集日志、向禅道提单，然后继续执行后续步骤。
- 登录和测试前准备失败时直接中止主流程（已提单）。
