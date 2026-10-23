# Agent 初始化脚本目录化整理设计文档

## 1. 背景与目标

当前 `agent/utils/project-scaffolder.ts` 生成的 demo-app 初始结构采用「模块下扁平页面 + 集中式 `data/<module>.mock.ts`」布局：

```
modules/<module>/<page>.page.ts
data/<module>.mock.ts
config/<module>.config.json
routes/<module>/<module>.route.ts
```

当模块下页面增多时，页面实体与 mock 数据分散在不同目录，可读性下降。近期在 `demo-apps/aisecgw-demo` 中已将策略模板相关文件整理到同一子目录：

```
modules/protection-setting/strategy-template/
  ├── strategy-template.page.ts
  ├── strategy-template.ops.ts
  └── strategy-template.mock.ts
```

本文档定义如何修改 Agent 初始化脚本，使生成结构参考上述模式，将每个页面的测试信息按目录分类整理，提高可读性与可维护性。

## 2. 范围

**在范围内：**
- `agent/utils/project-scaffolder.ts` 中的文件路径与生成逻辑调整。
- `agent/utils/project-scaffolder.spec.ts` 中断言同步更新。

**不在范围内：**
- 不修改已有 demo-app 文件（已手动整理完成）。
- 不修改 maf 目录下稳定代码。
- 不修改 ops 文件的自动生成逻辑（ops 属于录制后补充，不在初始化脚本中生成）。

## 3. 设计原则

- **目录即分类**：一个页面一个子目录，子目录内包含该页面所有初始化测试信息（Page Entity、Mock 数据）。
- **模块级配置保留**：`config/<module>.config.json` 仍作为模块总览，包含所有页面的冒烟用例占位。
- **向后兼容**：函数签名尽可能不变；仅调整输出文件路径与内容模板。
- **测试先行**：先更新单元测试断言描述新结构，再调整实现，确保变更可验证。

## 4. 目标结构

以 `实时防护 → 风险告警` 为例，初始化脚本生成：

```
modules/realtime-protection/
  ├── risk-warning/
  │   ├── risk-warning.page.ts
  │   └── risk-warning.mock.ts
  └── security-audit/
      ├── security-audit.page.ts
      └── security-audit.mock.ts
config/realtime-protection.config.json
routes/realtime-protection/realtime-protection.route.ts
```

不再生成：
- `data/realtime-protection.mock.ts`
- `data/.gitkeep`（若 data 目录不再存放文件）

## 5. 组件与改动点

### 5.1 新增页面级 mock 生成函数

新增 `buildPlaceholderPageMock(moduleKey, moduleTitle, page)`：
- 导出常量名：`${toCamelCase(pageKey)}Mock`
- 包含字段：`title`、`key`、`menuPath`、`placeholder`
- 注释使用中文

### 5.2 页面实体路径调整

`buildPlaceholderPageEntity` 保持源码不变，但输出路径改为：

```
modules/<module>/<page>/<page>.page.ts
```

### 5.3 模块总路线 import 调整

`buildModuleRoute` 生成的 import 路径改为：

```typescript
import { RealtimeProtectionRiskWarningPage } from '../../modules/realtime-protection/risk-warning/risk-warning.page';
```

### 5.4 scaffold 文件列表调整

`scaffoldAisecgwDemoProject` 中：
- 移除 `data/<module>.mock.ts` 生成。
- 移除 `data/.gitkeep` 创建（data 目录不再使用）。
- 在生成 Page Entity 的循环中，同时生成对应 mock 文件。

### 5.5 单元测试断言更新

`project-scaffolder.spec.ts` 中：
- `buildModuleRoute` 测试断言 import 路径包含子目录。
- `scaffoldAisecgwDemoProject` 测试断言检查子目录下的 `.page.ts` 和 `.mock.ts`，并断言不存在 `data/<module>.mock.ts`。

## 6. 数据流

1. Agent 分析菜单结构，得到 `SitemapLink[]`。
2. `groupMenuByTopLevel` 按一级菜单分组成 `ModuleGroup[]`。
3. `scaffoldAisecgwDemoProject` 遍历每个模块和页面：
   - 为每个页面调用 `buildPlaceholderPageEntity` 和 `buildPlaceholderPageMock`，输出到 `modules/<module>/<page>/`。
   - 生成 `config/<module>.config.json`。
   - 调用 `buildModuleRoute` 生成模块总路线，import 指向子目录。
4. 单元测试验证生成文件路径与内容。

## 7. 错误处理

- 若 `derivePageKey(page)` 返回中文或非法字符，仍按现有逻辑回退到 `toKebabCase(page.text)`。
- 子目录创建由调用方根据 `filePath` 自行处理（现有 `file-writer` 会递归创建目录）。

## 8. 测试策略

- `npx tsc --noEmit` 验证类型无误。
- `npx playwright test agent/utils/project-scaffolder.spec.ts --workers=1 --reporter=list` 验证单元测试通过。
- `npx playwright test agent --workers=1 --reporter=list` 验证 Agent 相关测试全量通过。

## 9. 验收标准

- [ ] 初始化脚本为每个页面生成独立子目录。
- [ ] 子目录内同时包含 `*.page.ts` 和 `*.mock.ts`。
- [ ] 不再生成 `data/<module>.mock.ts`。
- [ ] 模块总路线 import 路径指向子目录。
- [ ] `project-scaffolder.spec.ts` 断言与新结构一致且全部通过。
- [ ] `npx tsc --noEmit` 无错误。
- [ ] `npx playwright test agent --workers=1 --reporter=list` 全部通过。
