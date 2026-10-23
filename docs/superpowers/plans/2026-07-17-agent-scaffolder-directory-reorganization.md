# Agent 初始化脚本目录化整理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修改 `agent/utils/project-scaffolder.ts`，使生成的 demo-app 初始结构从「模块下扁平页面 + 集中式 data/<module>.mock.ts」升级为「每个页面一个子目录，页面实体与 mock 数据按目录分类整理」，参考当前 `modules/protection-setting/strategy-template/` 的组织方式。

**Architecture:** 调整 scaffold 生成器中的文件路径计算逻辑，使每个页面的 Page Entity 和 Mock 数据落入同一子目录；保留模块级 config；同步更新模块总路线的 import 路径以及单元测试断言。

**Tech Stack:** TypeScript, Playwright, 中文文案常量。

## Global Constraints

- 全部提示词、代码注释、Git 提交信息、日志报错使用中文。
- 变量/函数/类名使用英文，遵循 TypeScript 命名惯例。
- 文件名使用 kebab-case，Page entity 类名以 `Page` 结尾。
- Route 函数命名为 `runXxxRoute`。
- 新增/修改代码后运行 `npx tsc --noEmit` 做类型检查。
- Agent 相关测试使用 `npx playwright test agent --workers=1 --reporter=list`。
- 不自动 `git commit` 生成的文件，先生成到工作区供人工 review。

---

## File Structure

变更后每个页面将生成如下文件（以 `实时防护 → 风险告警` 为例）：

| 文件 | 状态 | 职责 |
|------|------|------|
| `modules/realtime-protection/risk-warning/risk-warning.page.ts` | 新建路径 | Page Entity（原 `modules/realtime-protection/risk-warning.page.ts`） |
| `modules/realtime-protection/risk-warning/risk-warning.mock.ts` | 新建路径 | 页面级 mock 数据（原 `data/realtime-protection.mock.ts` 中该页条目） |
| `config/realtime-protection.config.json` | 保留 | 模块级配置与冒烟用例占位 |
| `routes/realtime-protection/realtime-protection.route.ts` | 修改 | 模块总路线，import 路径指向子目录 |

不再生成：
- `data/<module>.mock.ts`（按页拆分后不再集中存放）
- `data/.gitkeep`（若该目录无文件则不再创建）

---

### Task 1: 新增页面级 mock 数据生成函数

**Files:**
- Modify: `agent/utils/project-scaffolder.ts`
- Test: `npx tsc --noEmit`, `npx playwright test agent/utils/project-scaffolder.spec.ts --workers=1 --reporter=list`

**Interfaces:**
- Produces: `buildPlaceholderPageMock(moduleKey: string, moduleTitle: string, page: SitemapLink): string` 函数，返回单个页面 mock 文件源码。

- [ ] **Step 1: 实现 `buildPlaceholderPageMock`**

在 `project-scaffolder.ts` 中新增函数：

```typescript
/** 生成单页面占位 mock 数据源码。 */
export function buildPlaceholderPageMock(
    moduleKey: string,
    moduleTitle: string,
    page: SitemapLink
): string {
    const pageKey = derivePageKey(page);
    const constName = toCamelCase(pageKey);
    const menuPath = buildPageMenuPath(page, moduleTitle);

    return `/**
 * ${moduleTitle} → ${page.text} 页面 mock 数据。
 * 由 Agent 项目脚手架自动生成，录制后补充真实测试数据。
 */

export const ${constName}Mock = {
    title: '${page.text}',
    key: '${pageKey}',
    menuPath: ${JSON.stringify(menuPath)},
    placeholder: '由 Agent 自动生成的占位数据，后续由录制或 PageMiner 补充',
} as const;
`;
}
```

- [ ] **Step 2: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 3: 运行 scaffolder 单元测试（此时断言仍按旧结构，会失败）**

Run: `npx playwright test agent/utils/project-scaffolder.spec.ts --workers=1 --reporter=list`
Expected: 部分断言失败（文件路径变化），失败信息用于指导 Task 4 更新断言。

---

### Task 2: 修改 Page Entity 生成路径与 import

**Files:**
- Modify: `agent/utils/project-scaffolder.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `buildPlaceholderPageMock`（Task 1）
- Produces: Page Entity 源码中 mock import 路径改为 `./${pageKey}.mock`。

- [ ] **Step 1: 修改 `buildPlaceholderPageEntity` 的 mock import**

找到 `buildPlaceholderPageEntity` 中关于 mock 的 import（当前无 import，需新增）：

```typescript
import { ${toPascalCase(derivePageKey(page))}Mock } from './${derivePageKey(page)}.mock';
```

如果当前函数未引用 mock，可暂时保留 import 作为后续扩展点，并在文件头添加注释说明。

实际上，当前占位 Page Entity 不消费 mock。为保持 YAGNI，本步骤仅调整文件生成路径，不强制引入未使用的 import。在 `expectLoaded` 中仍仅校验 `body` 可见。

- [ ] **Step 2: 更新文件输出路径计算**

当前 `buildPlaceholderPageEntity` 返回 `{ filePath, content }`，其中 `filePath` 为：

```typescript
path.join(outputRoot, 'modules', group.key, `${pageKey}.page.ts`)
```

改为：

```typescript
path.join(outputRoot, 'modules', group.key, pageKey, `${pageKey}.page.ts`)
```

- [ ] **Step 3: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

---

### Task 3: 修改模块总路线 import 路径

**Files:**
- Modify: `agent/utils/project-scaffolder.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `buildPageEntityClassName`（现有）
- Produces: `buildModuleRoute` 生成的 import 路径指向子目录。

- [ ] **Step 1: 更新 `buildModuleRoute` 的 import 路径**

当前生成：

```typescript
import { ${className} } from '../../modules/${moduleKey}/${pageKey}.page';
```

改为：

```typescript
import { ${className} } from '../../modules/${moduleKey}/${pageKey}/${pageKey}.page';
```

- [ ] **Step 2: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

---

### Task 4: 更新 `scaffoldAisecgwDemoProject` 文件列表

**Files:**
- Modify: `agent/utils/project-scaffolder.ts`
- Test: `npx tsc --noEmit`, `npx playwright test agent/utils/project-scaffolder.spec.ts --workers=1 --reporter=list`

**Interfaces:**
- Consumes: `buildPlaceholderPageMock`（Task 1）、更新后的 `buildPlaceholderPageEntity`（Task 2）
- Produces: `scaffoldAisecgwDemoProject` 返回的文件列表包含子目录下的 page 和 mock，不再包含 `data/<module>.mock.ts`。

- [ ] **Step 1: 移除 `data/<module>.mock.ts` 生成**

在 `scaffoldAisecgwDemoProject` 中删除以下代码块：

```typescript
files.push({
    filePath: path.join(dataDir, `${group.key}.mock.ts`),
    content: buildModuleMock(group.title, group.key, modulePages),
});
```

并移除 `dataDir` 相关的 `.gitkeep` 创建（若 data 目录不再存放任何文件）。

- [ ] **Step 2: 为每个页面新增 mock 文件**

在生成 Page Entity 的循环中，同时生成 mock 文件：

```typescript
for (const page of modulePages) {
    const pageKey = derivePageKey(page);
    files.push({
        filePath: path.join(outputRoot, 'modules', group.key, pageKey, `${pageKey}.page.ts`),
        content: buildPlaceholderPageEntity(group.key, group.title, page),
    });
    files.push({
        filePath: path.join(outputRoot, 'modules', group.key, pageKey, `${pageKey}.mock.ts`),
        content: buildPlaceholderPageMock(group.key, group.title, page),
    });
}
```

- [ ] **Step 3: 类型检查与测试**

Run: `npx tsc --noEmit`
Expected: 无错误。

Run: `npx playwright test agent/utils/project-scaffolder.spec.ts --workers=1 --reporter=list`
Expected: 仍有断言失败，进入 Task 5 修复。

---

### Task 5: 更新 project-scaffolder.spec.ts 断言

**Files:**
- Modify: `agent/utils/project-scaffolder.spec.ts`
- Test: `npx playwright test agent/utils/project-scaffolder.spec.ts --workers=1 --reporter=list`

**Interfaces:**
- Consumes: 更新后的 `scaffoldAisecgwDemoProject` 文件路径
- Produces: 与新结构匹配的测试断言。

- [ ] **Step 1: 更新 `buildModuleRoute` 测试断言**

当前期望：

```typescript
expect(code).toContain("import { RealtimeProtectionRiskWarningPage } from '../../modules/realtime-protection/risk-warning.page';");
```

改为：

```typescript
expect(code).toContain("import { RealtimeProtectionRiskWarningPage } from '../../modules/realtime-protection/risk-warning/risk-warning.page';");
```

- [ ] **Step 2: 更新 `scaffoldAisecgwDemoProject` 测试断言**

当前期望：

```typescript
expect(paths).toContain(path.join('/tmp/demo', 'modules/realtime-protection/risk-warning.page.ts'));
expect(paths).toContain(path.join('/tmp/demo', 'modules/access-control/access-control.page.ts'));
expect(paths).toContain(path.join('/tmp/demo', 'data/realtime-protection.mock.ts'));
expect(paths).toContain(path.join('/tmp/demo', 'data/access-control.mock.ts'));
```

改为：

```typescript
expect(paths).toContain(path.join('/tmp/demo', 'modules/realtime-protection/risk-warning/risk-warning.page.ts'));
expect(paths).toContain(path.join('/tmp/demo', 'modules/realtime-protection/risk-warning/risk-warning.mock.ts'));
expect(paths).toContain(path.join('/tmp/demo', 'modules/access-control/access-control/access-control.page.ts'));
expect(paths).toContain(path.join('/tmp/demo', 'modules/access-control/access-control/access-control.mock.ts'));
expect(paths).not.toContain(path.join('/tmp/demo', 'data/realtime-protection.mock.ts'));
expect(paths).not.toContain(path.join('/tmp/demo', 'data/access-control.mock.ts'));
```

- [ ] **Step 3: 运行测试**

Run: `npx playwright test agent/utils/project-scaffolder.spec.ts --workers=1 --reporter=list`
Expected: 全部通过。

---

### Task 6: 全量类型检查与 Agent 测试

**Files:**
- 全部修改文件
- Test: `npx tsc --noEmit`, `npx playwright test agent --workers=1 --reporter=list`

- [ ] **Step 1: 全量类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 2: 运行 Agent 相关测试**

Run: `npx playwright test agent --workers=1 --reporter=list`
Expected: 全部通过（包括 project-scaffolder.spec.ts）。

---

## Self-Review

**1. Spec coverage:**
- 新增页面级 mock 生成函数：Task 1。
- Page Entity 子目录化：Task 2。
- 模块总路线 import 更新：Task 3。
- scaffold 文件列表更新：Task 4。
- 单元测试断言更新：Task 5。
- 全量验证：Task 6。

**2. Placeholder scan:**
- 无 TBD/TODO/"implement later" 等占位描述。
- 每个代码步骤均给出完整源码片段。

**3. Type consistency:**
- `buildPlaceholderPageMock` 使用现有 `derivePageKey`、`buildPageMenuPath`、`toCamelCase`，签名与调用一致。
- 文件路径更新后，`buildModuleRoute` 的 import 路径与 `scaffoldAisecgwDemoProject` 的输出路径一致。
