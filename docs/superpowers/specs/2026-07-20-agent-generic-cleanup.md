# agent 通用化改造设计

## 设计目标

把 `agent/` 从“内置 aisecgw/maf 业务知识”改造成“读取外部配置即可适配不同 Ant Design Pro 项目”的通用引擎，且**用户不需要手动填写配置**——所有业务相关配置都由 agent 自己生成。

## 配置层

### 配置文件

- 默认读取当前工作目录下的 `agent.config.json`。
- 可通过环境变量 `AGENT_CONFIG_PATH` 显式指定路径。
- 若文件不存在，返回空配置；各消费者使用内部提供的通用默认值。

### 配置接口

```ts
export interface OpsCatalogEntry {
    /** ops 模块的 import 路径，例如 "maf/modules/application/app.ops" */
    modulePath: string;
    /** 该模块中可被 route 复用的函数名列表 */
    functions: string[];
}

export interface PageCatalogEntry {
    name: string;
    className: string;
    filePath: string;
    /** URL 匹配正则的字符串形式，例如 "risk-warning|riskWarning" */
    urlPattern: string;
}

export interface AgentConfig {
    /** demo 项目根目录，相对 cwd */
    demoRoot?: string;

    /** 全局侧边栏/导航选择器 */
    globalNavSelector?: string;

    /** 菜单 fallback 选择器列表（按优先级） */
    menuFallbackSelectors?: string[];

    /** 页面内容区选择器 */
    contentSelector?: string;

    /** 加载 spinner 选择器 */
    spinnerSelector?: string;

    /** DOM 提取时优先作为上下文容器的 class 列表 */
    contextClasses?: string[];

    /** 页面标题栏 class 列表 */
    titleBarClasses?: string[];

    /** 搜索输入框所在上下文 class 列表 */
    searchInputContextClasses?: string[];

    /** 抽屉容器选择器 */
    drawerSelectors?: string[];

    /** 遮罩层选择器 */
    maskSelectors?: string[];

    /** Tab 栏选择器 */
    tabBarSelectors?: string[];

    /** 已知 page entity 目录 */
    pageCatalog?: PageCatalogEntry[];

    /** 已知可复用 ops 目录 */
    opsCatalog?: OpsCatalogEntry[];
}
```

### 加载器

```ts
export function loadAgentConfig(cwd = process.cwd()): AgentConfig {
    const configPath = process.env.AGENT_CONFIG_PATH ?? path.join(cwd, 'agent.config.json');
    if (!fs.existsSync(configPath)) {
        return {};
    }
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    return validateAgentConfig(raw);
}
```

校验规则：
- `demoRoot` 若存在须为字符串。
- `pageCatalog` / `opsCatalog` 若存在须为数组，元素必填字段缺失时抛错。
- 其余选择器类字段须为字符串数组或单一字符串。

加载失败时错误信息必须告诉用户如何重新生成：

```
未找到 agent.config.json，请先运行：npx tsx agent/cli.ts init --demo-root <demo-root>
```

## 配置生成器

所有配置必须由 agent 生成，用户不手写。生成器分两部分：

### 1. 文件系统扫描（静态部分）

`generateAgentConfig(demoRoot)` 扫描 demo 项目目录：

- **pageCatalog**：遍历 `demoRoot/modules/**/*.page.ts`。
  - 用正则提取 `export class ClassName`。
  - `name` 由文件名 kebab-case 得到。
  - `className` 为提取到的类名。
  - `filePath` 为相对 demoRoot 的路径（保留 `.ts` 扩展名）。
  - `urlPattern` 由 name 推导：`risk-warning|riskWarning`。
- **opsCatalog**：遍历 `demoRoot/modules/**/*.ops.ts` 与 `demoRoot/modules/_shared/auth.ts`。
  - 对每个文件提取所有 `export async function name`。
  - `modulePath` 为相对 demoRoot 的路径去掉 `.ts`。
  - `functions` 为提取到的函数名列表。

扫描不到任何 page/ops 文件时，生成空数组，不影响运行。

### 2. DOM 观察（动态部分，可选但推荐）

仅靠文件扫描无法知道 aisecgw 自定义 CSS 类。因此生成器支持可选的 DOM 观察模式：

```ts
export interface GenerateConfigOptions {
    /** 是否登录并访问页面以观察 CSS 类 */
    observe?: boolean;
    /** 登录用户名 */
    username?: string;
    /** 登录密码 */
    password?: string;
    /** 目标应用 base URL */
    baseUrl?: string;
}
```

当 `observe: true` 时：

1. 用 Playwright 登录应用。
2. 从 sitemap 或已知菜单取 3~5 个代表性页面。
3. 对每个页面调用 `extractDomInfo(page, genericConfig)`（使用通用 Ant Design 选择器）。
4. 聚合观察结果：
   - `globalNavSelector`：出现次数最多的 `<aside>` / `.ant-layout-sider` / 包含菜单链接的容器选择器。
   - `contextClasses`：交互元素祖先中最频繁的容器 class（排除 Ant Design 通用类）。
   - `titleBarClasses`：文本内容与页面标题匹配的元素祖先 class。
   - `tabBarSelectors`：包含 `role=tablist` 或 `.ant-tabs-nav` 的容器选择器。
   - `drawerSelectors` / `maskSelectors` / `spinnerSelector`：使用通用 Ant Design 默认值。
5. 把观察到的选择器写入配置。

如果用户不开启 `observe`，生成器只输出通用 Ant Design 默认选择器和文件扫描得到的 catalogs。对于 aisecgw 这类自定义类较多的项目，首次 init 后建议再跑一次 `npx tsx agent/cli.ts init --observe`。

### 3. 生成入口

- `scaffoldDemoProject` 初始化 demo 项目后自动调用 `generateAgentConfig(demoRoot)`。
- CLI 增加（或复用 `init` 的 `--observe` 参数）：
  ```bash
  npx tsx agent/cli.ts init --demo-root demo-apps/aisecgw-demo --observe
  ```
- 单独重新生成配置：
  ```bash
  npx tsx agent/cli.ts init --demo-root demo-apps/aisecgw-demo --observe
  ```

## 消费者改造

### dom-extractor.ts

当前硬编码：
- `GLOBAL_NAV_SELECTOR = '.t-left-sider'`
- `CONTEXT_CLASSES` 含 `.page-risk-warning`、`.page-audit-warning-list`、`.t-commom-titlebar-box`、`.t-common-box`、`.realtime-search-left`
- `DRAWER_SELECTORS`、`MASK_SELECTORS`、`TAB_BAR_SELECTORS`

改造后：
- 从配置读取上述选择器/类名。
- 提供通用默认值：
  - `globalNavSelector`: `.ant-layout-sider`
  - `contextClasses`: `['.ant-layout-content', '.ant-pro-page-container']`
  - `drawerSelectors`: `['.ant-drawer']`
  - `maskSelectors`: `['.ant-drawer-mask', '.ant-modal-mask']`
  - `tabBarSelectors`: `['.ant-tabs-bar', '.ant-tabs-nav']`
- `extractDomInfo(page, config?)` 增加可选参数；不传则调用 `loadAgentConfig()`。

### menu.ts

当前硬编码：
- fallback selector `.t-left-sider [title="${title}"]`

改造后：
- 使用 `config.globalNavSelector` 构造 fallback：`${config.globalNavSelector} [title="${title}"]`。
- 若未配置 globalNavSelector，则跳过该 fallback，仅使用通用选择器（`button`, `[role="menuitem"]` 等）。
- 错误提示引导用户运行 init 生成配置。

### scan-ops-rule-engine.ts

当前硬编码：
- 页面标题识别使用 `.t-commom-titlebar-box` / `.t-tx-title-bar`
- 搜索输入框使用 `.realtime-search-left`

改造后：
- 标题识别：`config.titleBarClasses`。
- 搜索框上下文：`config.searchInputContextClasses`。
- 默认值保持通用：`['.ant-page-header-heading', '.page-title']` 等。

### scout/batch-scout.ts

当前硬编码：
- 菜单选择器 `.t-left-sider [title="..."]`
- 标题栏类 `.t-commom-titlebar-box`、`.t-tx-title-bar`、`.page-risk-strategy`

改造后：
- 统一读取 `config.globalNavSelector`、`config.titleBarClasses`、`config.contextClasses`。
- 登录选择器也建议可配置，本次先保留通用默认值（`input#username` 等），后续可扩展。

### tools/page-catalog.ts

当前：函数内硬编码返回 maf page 列表。

改造后：
- 读取 `config.pageCatalog ?? []`。
- 接口不变，返回值类型保持 `PageCatalogEntry[]`。
- 若配置为空，返回空数组。

### nodes/route-coder.node.ts

当前：`availableOps` 是 import 进来的具体函数对象映射。

改造后：
- 读取 `config.opsCatalog`。
- `availableOps` 改为 `Map<string, { modulePath: string; functionName: string }>`。
- 生成 route 代码时，根据 modulePath/functionName 动态输出 import 语句和调用。
- 保持现有 route 生成逻辑不变，只改 ops 解析和代码生成部分。

### cli.ts / target-config.ts / scan-ops.spec.ts

- `target-config.ts` 中 `demoRoot` 默认值改为 `demo-apps/default-demo`；若未设置 `AGENT_DEMO_ROOT` 且默认目录不存在，给出明确错误提示并告知如何运行 init。
- `cli.ts` 的 `init` 命令描述改为“初始化 demo 项目骨架并生成 agent.config.json”，默认 `--demo-root` 同步改为 `demo-apps/default-demo`。
- `scan-ops.spec.ts` 不再硬编码 `demo-apps/aisecgw-demo`，改用 `loadTargetConfig().demoRoot` 或环境变量。

### project-scaffolder.ts / scaffold-demo.spec.ts

- `scaffoldAisecgwDemoProject` 重命名为 `scaffoldDemoProject`。
- 参数中去掉 aisecgw 专属字段，改为接收 `appName` 等通用字段。
- 初始化流程最后调用 `generateAgentConfig(outputRoot)`，自动写出 `agent.config.json`。
- `agent/scaffold-aisecgw-demo.spec.ts` 重命名为 `agent/scaffold-demo.spec.ts`，测试数据改为通用示例（如“示例应用 / 示例菜单”），并断言生成了 `agent.config.json`。

### Prompt 示例

`agent/prompt/scan-ops/scan-ops.prompt.ts` 中的示例：
- 外层 Tab 示例改为 `".ant-tabs-nav div[role=tab]:has-text(\"外层 Tab A\")"`。
- 内层 Tab 示例改为 `".ant-tabs-tabpane-active .ant-tabs-nav div[role=tab]:has-text(\"内层 Tab 1\")"`。
- 去掉 `page-audit-warning-list`、`异常行为告警`、`告警列表` 等业务文本。

## aisecgw 配置生成流程

初始化 aisecgw-demo 时：

```bash
npx tsx agent/cli.ts init --demo-root demo-apps/aisecgw-demo --observe
```

生成器会：

1. 扫描 `demo-apps/aisecgw-demo/modules/**/*.page.ts` 得到 `pageCatalog`。
2. 扫描 `demo-apps/aisecgw-demo/modules/**/*.ops.ts` 与 `_shared/auth.ts` 得到 `opsCatalog`。
3. 登录应用，访问若干页面，观察并写入自定义 CSS 类名。
4. 输出 `demo-apps/aisecgw-demo/agent.config.json`。

运行 scan-ops 时：

```bash
AGENT_CONFIG_PATH=demo-apps/aisecgw-demo/agent.config.json npx tsx agent/cli.ts scan-ops --target risk-warning
```

运行 main-demo 时 Playwright 已能读取该配置（loader 默认读 cwd 的 `agent.config.json`，因此也可把配置软链或复制到根目录，或在 Playwright 配置里设置 `AGENT_CONFIG_PATH`）。

## 测试策略

1. 新增 `agent/config/agent-config.spec.ts`：
   - 从 `AGENT_CONFIG_PATH` 加载配置。
   - 文件不存在时返回空配置。
   - 校验必填字段缺失时抛错。
   - 使用 fixture 文件扫描生成 `pageCatalog` / `opsCatalog`。
2. 更新 `agent/utils/dom-extractor.spec.ts`：
   - 用 fixture 配置调用 `extractDomInfo(page, fixtureConfig)`，验证自定义选择器生效。
3. 更新 `agent/utils/menu.spec.ts`（如有）或内联测试，验证 fallback 选择器从配置读取。
4. 更新 `agent/utils/scan-ops-rule-engine.spec.ts`：
   - 提供 `titleBarClasses` 和 `searchInputContextClasses` 配置，验证识别结果。
5. 更新 `agent/utils/project-scaffolder.spec.ts`：
   - 使用通用 `scaffoldDemoProject` 和通用测试数据。
   - 断言输出目录中包含 `agent.config.json`。
6. 更新 `agent/prompt/scan-ops/scan-ops.prompt.spec.ts`：
   - 断言 prompt 中不再出现 aisecgw 业务文本，示例为通用 Ant Design 选择器。
7. 集成验证：
   - 删除旧的 `demo-apps/aisecgw-demo/agent.config.json`（如有），重新 `init --observe` 生成。
   - `AGENT_CONFIG_PATH=demo-apps/aisecgw-demo/agent.config.json npx playwright test demo-apps/aisecgw-demo/routes/main-demo.spec.ts --workers=1` 通过。

## 接口变更

- `extractDomInfo(page, config?)` 增加可选参数。
- `buildPageCatalog()` 签名不变，内部行为改变。
- `route-coder.node.ts` 内部 `availableOps` 结构改变，对外输出不变。
- `scaffoldAisecgwDemoProject` 重命名为 `scaffoldDemoProject`。
- 新增 `generateAgentConfig(demoRoot, options?)`。

## 兼容性说明

- 改造后，直接在仓库根目录运行 scan-ops 等命令需要先执行 init 生成配置，否则使用通用默认值，可能无法匹配 aisecgw 页面。
- 为降低使用成本，`init` 命令会一次性生成项目骨架 + `agent.config.json`。
- 建议在根目录保留一份 `agent.config.example.json`（或文档），展示生成后的配置样子，但不把 aisecgw 专属配置作为默认提交到根目录。

## 用户无感设计

- 所有配置项都有默认值（通用 Ant Design）。
- 运行 `init --observe` 后，用户无需手动填写任何字段。
- 如果某个选择器在运行时匹配不到元素，错误信息会提示：
  - “未找到匹配 `xxx` 的元素，可能是 `agent.config.json` 中 `xxx` 配置不准确，请重新运行 `npx tsx agent/cli.ts init --demo-root <root> --observe`”。
