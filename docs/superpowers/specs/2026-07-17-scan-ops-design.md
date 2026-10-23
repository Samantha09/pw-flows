# scan-ops 设计文档

## 1. 目标

在 `init` 之后、`record` 之前，增加一个轻量补充步骤 `scan-ops`。

它登录目标应用后，按菜单路径进入 `init` 已生成的各个业务页面，提取页面 DOM，识别基础元素（页面标题、搜索框、查询按钮、新增按钮、刷新按钮、表格、Tab 等），并更新 `init` 生成的占位 Page Entity 与 ops 文件。

定位：**补充步骤，不强制完美**。识别失败或不准确的地方保留原占位实现，留给后续 `record` / `generate:entity` 处理。

## 2. 范围

### 2.1 输入

- `init` 生成的 `demo-apps/aisecgw-demo/config/*.config.json`
- `init` 生成的 `demo-apps/aisecgw-demo/modules/{module}/{page}/{page}.page.ts`
- `init` 生成的 `demo-apps/aisecgw-demo/modules/{module}/{page}/{page}.ops.ts`
- `login.env` / `agent.env` 中的登录与 LLM 配置

### 2.2 输出

- 更新后的 `demo-apps/aisecgw-demo/modules/{module}/{page}/{page}.page.ts`
- 更新后的 `demo-apps/aisecgw-demo/modules/{module}/{page}/{page}.ops.ts`

### 2.3 不做的事

- 不生成 spec / route / config
- 不深度录制交互
- 不点击表格行、不打开抽屉 / 弹窗
- 不做业务断言
- 不影响 LangGraph 主 Agent 路径的 `maf/` 产物

## 3. CLI 接口

`scan-ops` 作为 `pw-flows-agent` 的一个子命令注册到 `agent/cli.ts`。

```bash
# 默认 LLM 模式，扫描 init 生成的所有页面
npx pw-flows-agent scan-ops

# 只扫描指定模块下的所有页面
npx pw-flows-agent scan-ops --module real-time-protection

# 只扫描指定页面（与 record 的 --target 语义对齐）
npx pw-flows-agent scan-ops --target risk-warning

# 降级为规则识别模式，不调用 LLM
npx pw-flows-agent scan-ops --mode rule

# 指定 LLM Provider（默认 kimi）
npx pw-flows-agent scan-ops --llm-provider claude

# 继承已有的通用选项
npx pw-flows-agent scan-ops --env-file .env.staging --headed --debug
```

### 3.1 新增选项

| 选项 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `--module <key>` | string | - | 只扫描指定模块下的页面 |
| `--target <key>` | string | - | 只扫描指定页面 |
| `--mode <llm\|rule>` | string | `llm` | 识别模式：LLM 或规则 |
| `--llm-provider <claude\|kimi>` | string | `kimi` | LLM Provider，默认读取 `AGENT_LLM_PROVIDER` 环境变量 |

`--module` 与 `--target` 互斥，同时传入时报错。

## 4. 扫描流程

```text
加载 init 生成的 config/*.config.json
    │
    ▼
加载 login.env / agent.env 并登录应用
    │
    ▼
根据 --module / --target 确定待扫描页面列表
    │
    ▼
遍历每个页面：
    ├─ 通过 clickMenuItemByText 进入页面
    ├─ waitForContentLoaded 等待内容加载
    ├─ extractDomWithTabs 提取 DOM
    │
    ├─ mode=llm:
    │    ├─ buildScanOpsPrompt(dom)
    │    ├─ 调用 LLMProvider.chat
    │    ├─ 解析并校验 JSON
    │    └─ 失败则跳过该页面
    │
    ├─ mode=rule:
    │    └─ 基于 DOM 特征规则识别基础元素
    │
    ├─ 合并识别结果到现有 .page.ts / .ops.ts（保守覆盖）
    └─ 记录该页面处理结果
    │
    ▼
输出扫描报告
```

## 5. 页面导航与 DOM 提取

`scan-ops` 复用现有工具函数，不重新实现：

| 复用能力 | 来源 | 用途 |
|----------|------|------|
| `clickMenuItemByText` | `agent/utils/menu.ts` | 按菜单路径进入目标页面 |
| `waitForContentLoaded` | `agent/utils/menu.ts` | 等待内容区加载完成 |
| `extractDomWithTabs` | `agent/utils/tab-explorer.ts` | 提取页面 DOM 摘要，含 Tab 信息 |
| `loadLoginEnv` / `loadDotEnv` | `agent/utils/env.ts` | 加载环境变量 |
| `performLogin` / `login` | `agent/utils/login.ts` / `modules/_shared/auth.ts` | 登录 |

## 6. 识别模式

### 6.1 LLM 模式（默认）

调用 `LLMProvider.chat`，prompt 要求 LLM 只识别页面基础元素，输出结构化 JSON。

#### 6.1.1 LLM 输出 JSON Schema

```json
{
  "pageLocators": [
    {
      "name": "pageHeading",
      "selector": ".page-title",
      "description": "页面标题"
    },
    {
      "name": "searchInput",
      "selector": ".search-form input[type='text']",
      "description": "搜索输入框"
    },
    {
      "name": "searchButton",
      "selector": ".search-form button:has-text('查询')",
      "description": "查询按钮"
    },
    {
      "name": "addButton",
      "selector": "button:has-text('新增')",
      "description": "新增按钮"
    }
  ],
  "opsFunctions": [
    {
      "name": "searchByKeyword",
      "parameters": "page: Page, keyword: string",
      "body": "const p = new RealTimeProtectionRiskWarningPage(page);\nawait p.searchInput.fill(keyword);\nawait p.searchButton.click();"
    },
    {
      "name": "clickAddButton",
      "parameters": "page: Page",
      "body": "const p = new RealTimeProtectionRiskWarningPage(page);\nawait p.addButton.click();"
    }
  ]
}
```

#### 6.1.2 Prompt 约束

- 只关注当前页面内容区元素，忽略 `isGlobalNav: true` 的全局导航
- 选择器优先级：`id` > `data-testid` > `aria-label` > `role+文本` > `class`，避免 XPath
- 只生成基础定位器和基础 ops，不要生成复杂表格行操作、弹窗处理、表单填写等
- 如果页面结构不支持某个元素，对应的 `pageLocators` / `opsFunctions` 项留空或省略
- 必须输出合法 JSON，不要有 markdown 代码块包裹

### 6.2 规则模式

`--mode rule` 时跳过 LLM 调用，使用预定义规则识别基础元素。

| 定位器名 | 识别规则 |
|----------|----------|
| `pageHeading` | 优先 `h1`，其次 `.page-title`、`.t-page-title`、面包屑最后一项 |
| `searchInput` | `input[type='text']` 且 placeholder 含“搜索/查询/关键字”，或在含 `search` 类的容器内 |
| `searchButton` | 搜索输入框父容器内的 `button`，文本含“查询/搜索” |
| `addButton` | 文本含“新增/添加/创建”的 `button` |
| `refreshButton` | 文本含“刷新”的 `button` |
| `dataTable` | `table`、`.el-table`、`.ant-table` |
| `tabList` | `.ant-tabs-tab`、`.el-tabs__item` |

规则模式下只生成对应定位器，ops 函数由 scan-ops 根据定位器存在性自动生成（例如识别到 `searchInput` 和 `searchButton` 就生成 `searchByKeyword`）。

## 7. 保守覆盖策略

### 7.1 `.page.ts` 覆盖规则

- 保留：类名、构造函数、`navigateViaMenu()`、`expectLoaded()` 方法签名
- 补充/替换：定位器 getter
- 若 LLM/规则未识别到某个定位器，保留 init 生成的占位
- 不删除 init 已生成的定位器

### 7.2 `.ops.ts` 覆盖规则

- 只替换内部包含“占位”字样或 `TODO` 注释的函数
- 不删除 init 已生成的函数
- 允许新增 scan-ops 识别出的新函数
- 已手动修改（不再包含占位标记）的函数不被覆盖

### 7.3 识别“占位函数”的启发式

满足以下任一条件即视为占位函数：

- 函数体只包含 `console.log('xxx占位')`
- 函数体包含 `// TODO` 或 `// TODO:`
- 函数体为空或只有 `console.log`

## 8. 错误处理

| 场景 | 处理方式 | 是否影响退出码 |
|------|----------|----------------|
| 单页面菜单导航失败 | 跳过该页面，记录日志 | 否 |
| 页面加载超时 | 跳过该页面，记录日志 | 否 |
| LLM 返回无法解析为 JSON | 跳过该页面，记录原始返回 | 否 |
| 规则模式未识别到任何元素 | 保留占位，记录日志 | 否 |
| 某函数识别失败 | 保留占位，记录日志 | 否 |
| 登录失败 | 命令失败 | 是 |
| 找不到 init 产物 | 命令失败 | 是 |
| `--module` 与 `--target` 同时传入 | 命令失败 | 是 |

退出码策略：

- 整体退出码为 `0`，表示 scan-ops 已尽力完成补充
- 登录失败、环境缺失、参数错误等致命错误退出码为 `1`
- 结束时输出摘要：`成功 N 页，跳过 M 页，生成/更新 K 个函数`

## 9. 产物示例

### 9.1 更新前（init 生成）

```ts
// risk-warning.page.ts
export class RealTimeProtectionRiskWarningPage {
    constructor(private readonly page: Page) {}

    get pageHeading(): Locator {
        return this.page.locator('body');
    }

    async navigateViaMenu(): Promise<void> {
        await clickMenuItemByText(this.page, '风险告警', ['实时防护']);
    }

    async expectLoaded(): Promise<void> {
        await expect(this.pageHeading).toBeVisible();
    }
}
```

```ts
// risk-warning.ops.ts
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    // TODO: 录制后补充搜索输入框定位和断言
    console.log('searchByKeyword 占位：', keyword);
}

export async function clickAddButton(page: Page): Promise<void> {
    // TODO: 录制后补充新增按钮定位和点击
    console.log('clickAddButton 占位');
}
```

### 9.2 更新后（scan-ops 执行后）

```ts
// risk-warning.page.ts
export class RealTimeProtectionRiskWarningPage {
    constructor(private readonly page: Page) {}

    get pageHeading(): Locator {
        return this.page.locator('.page-title');
    }

    get searchInput(): Locator {
        return this.page.locator('.search-form input[type="text"]').first();
    }

    get searchButton(): Locator {
        return this.page.locator('.search-form button:has-text("查询")');
    }

    get addButton(): Locator {
        return this.page.locator('button:has-text("新增")');
    }

    async navigateViaMenu(): Promise<void> {
        await clickMenuItemByText(this.page, '风险告警', ['实时防护']);
    }

    async expectLoaded(): Promise<void> {
        await expect(this.pageHeading).toBeVisible();
    }
}
```

```ts
// risk-warning.ops.ts
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    const p = new RealTimeProtectionRiskWarningPage(page);
    await p.searchInput.fill(keyword);
    await p.searchButton.click();
}

export async function clickAddButton(page: Page): Promise<void> {
    const p = new RealTimeProtectionRiskWarningPage(page);
    await p.addButton.click();
}
```

## 10. 验收标准

- [ ] `npx pw-flows-agent scan-ops` 能成功登录并扫描 `init` 生成的页面
- [ ] LLM 模式下至少能正确更新 `pageHeading` 定位器
- [ ] LLM 模式下能生成 `searchByKeyword`、`clickAddButton` 等基础 ops
- [ ] 规则模式 `--mode rule` 不调用 LLM，也能生成部分基础 ops
- [ ] 单页面失败不影响整体流程继续执行
- [ ] 已手动修改的函数（不含占位标记）不被覆盖
- [ ] `--module` 与 `--target` 同时传入时命令失败并提示
- [ ] 类型检查通过 `npx tsc --noEmit`
- [ ] Agent 相关测试通过 `npx playwright test agent --workers=1 --reporter=list`

## 11. 回滚方案

- `scan-ops` 只修改 `demo-apps/aisecgw-demo/modules/` 下的 `.page.ts` 和 `.ops.ts`
- 回滚时可用 `git checkout demo-apps/aisecgw-demo/modules/` 恢复 init 生成的占位文件
- 若已运行 `record` 并生成了更完整的实现，则不应回滚 scan-ops 的结果，因为 record 产物已经覆盖

## 12. 已知遗留问题与后续优化

以下问题不影响当前核心功能，后续迭代中逐步优化：

1. **`mergePageEntity` 会全量重排 `.page.ts` 格式**
   - 当前通过 TypeScript Compiler API 重新打印整个 SourceFile，导致未改动成员的原始空白、换行、花括号风格被改写
   - 优化方向：使用 AST transform 只修改目标节点，保留原始格式

2. **`mergeOps` 仅按函数名匹配，未严格按 `name + parameters` 匹配**
   - 若用户手动调整过占位函数签名，会保留旧签名但替换函数体，可能导致新函数体引用未声明参数
   - 优化方向：匹配时同时校验参数签名，签名不一致时追加新函数或报错

3. **`hasActualExecution` 占位判定未覆盖所有边界情况**
   - 当前未识别 `debugger;`、空循环 `for(;;) {}` 等"占位式"手动代码
   - 优化方向：扩展实际执行语句的识别列表

4. **`mergeOps` 使用字符串切片混合方案**
   - 当前先 AST 定位函数范围，再字符串切片替换，扩展性不如纯 AST transform
   - 优化方向：完全使用 `ts.factory` 和 `ts.transform` 实现替换

5. **规则引擎未实现 `tabList` 识别**
   - 设计文档 6.2 节识别规则表包含 `tabList`，但当前实现未覆盖
   - 优化方向：补充 Tab 列表识别和 `switchToTab(name)` 操作生成

6. **每个页面都会新建 LLM Provider 实例**
   - `recognizeByLLM` 内部调用 `createLLM()`，批量扫描时存在重复初始化开销
   - 优化方向：将 LLM 实例提升到循环外复用

7. **CLI 调用方式**
   - 当前本地使用 `npx tsx agent/cli.ts scan-ops ...`，`pw-flows-agent` 命令未发布到 npm
   - 如需对外提供，需配置 `package.json` 的 `bin` 字段或发布 npm 包
