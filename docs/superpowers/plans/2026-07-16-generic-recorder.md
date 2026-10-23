# Plan: 将 Agent 录制脚本解耦为通用型脚本

## Context

当前 `agent/recorder/` 下的脚本与「风险告警」业务强耦合：
- 菜单路径（`['实时防护', '风险告警']`）、页面标题、文件名、类名、route 函数名全部硬编码；
- 输出目录写死为 `demo-apps/aisecgw-demo/{raw,modules,config,routes}/realtime-protection/`；
- route 生成使用硬编码方法调用模板，换页面就得改模板。

这导致每录制一个新页面都要复制粘贴改一套脚本。用户要求 recorder 里的脚本必须是通用型，业务差异通过配置注入。

## Recommended approach

### 1. 配置机制：JSON target 配置文件 + `AGENT_TARGET` 选择器

业务参数放在 `agent/recorder/targets/<target-name>.json`，例如 `risk-warning.json`：

```json
{
  "pageTitle": "风险告警",
  "menuPath": ["实时防护", "风险告警"],
  "featureSlug": "realtime-protection",
  "pageSlug": "risk-warning",
  "tabs": { "top": ["异常行为告警", "API合规性告警"], "inner": ["告警列表", "忽略记录", "威胁IP"] },
  "search": { "condition": "弱口令登录" },
  "actions": ["切换Tab", "选择检索条件", "导出", "导出记录", "下载", "删除记录"],
  "notes": "内层 Tab 仅在外层「异常行为告警」选中时出现"
}
```

- 必填字段：`pageTitle`、`menuPath`、`featureSlug`、`pageSlug`；
- 通过 `AGENT_TARGET=risk-warning` 选择目标；
- 通过 `AGENT_DEMO_ROOT=demo-apps/aisecgw-demo` 可覆盖输出根目录（默认就是这个）；
- `agent.env.example` 增加 `AGENT_TARGET=risk-warning` 示例。

选择 JSON 而不是环境变量的原因：字段是结构化数组/对象（menuPath、tabs、actions），环境变量需要逗号拼接且易错；JSON 与最终生成的 `risk-warning.config.json` 同构。

### 2. 新增公共模块 `agent/recorder/target-config.ts`

集中做加载、校验、命名与路径推导：

- `loadTargetConfig()`：读取 `AGENT_TARGET`，加载对应 JSON，校验必填字段，返回 `{ cfg, paths, entityClassName, routeFunctionName }`；
- `toPascalCase()`：`realtime-protection` → `RealtimeProtection`；
- `entityClassName = toPascalCase(featureSlug) + toPascalCase(pageSlug) + 'Page'`；
- `routeFunctionName = 'run' + toPascalCase(featureSlug) + toPascalCase(pageSlug) + 'Route'`；
- `menuTitle = menuPath.at(-1)`，`menuParents = menuPath.slice(0, -1)`，直接对接现有 `clickMenuItemByText`；
- `artifactPaths(cfg)` 统一推导：
  - raw：`demo-apps/aisecgw-demo/raw/{featureSlug}/{pageSlug}.manual.rec.ts` / `.manual.dom.json` / `.rec.ts` / `.dom.json`
  - entity：`modules/{featureSlug}/{pageSlug}.page.ts`
  - spec：`modules/{featureSlug}/{pageSlug}.spec.ts`
  - config：`config/{featureSlug}/{pageSlug}.config.json`
  - route：`routes/{featureSlug}/{pageSlug}.route.ts` / `routes/{featureSlug}/{pageSlug}.spec.ts`

### 3. 脚本改名与通用化

| 当前 | 新 |
|---|---|
| `manual-record-risk-warning.spec.ts` | `manual-record-page.spec.ts` |
| `explore-risk-warning.spec.ts` | `explore-page.spec.ts` |
| `generate-entity-from-raw.spec.ts` | 保留，内部参数化 |
| `generate-spec-from-entity.spec.ts` | 保留，内部参数化 |
| `generate-route-and-config.spec.ts` | 保留，内部参数化 |

**`manual-record-page.spec.ts`**
- 菜单导航使用 `cfg.menuTitle` / `cfg.menuParents`；
- 测试名、日志、录制描述全部由 `cfg` 生成；
- 输出到 `raw/{featureSlug}/{pageSlug}.manual.*`；
- 修复当前 `fs.rmSync(outputRoot)` 会清空整个 `demo-apps/aisecgw-demo/raw` 的问题，改为只清理当前 feature 目录和 `debug/`。

**`explore-page.spec.ts`**
- 菜单与 goal 由 `cfg` 生成；
- 输出统一到 `raw/{featureSlug}/`，与 manual-record 一致。

**`generate-entity-from-raw.spec.ts`**
- Prompt 中的菜单示例、类名、路径全部来自 `target-config.ts`。

**`generate-spec-from-entity.spec.ts`**
- Prompt 中的 spec 路径、entity import、Tab 说明、检索条件、动作列表全部来自 `cfg`。

**`generate-route-and-config.spec.ts`**
- config JSON 直接从 `cfg` 写，不再硬编码；
- route 生成改为 LLM 驱动：输入 entity 源码 + config JSON + `cfg.notes` + route 名称/导入路径骨架要求，输出 route 代码；
- spec wrapper 保持确定性模板。

### 4. 新增 target 配置示例

`agent/recorder/targets/risk-warning.json` 填入当前风险告警的所有硬编码值，保证 pipeline 行为不变。

### 5. `agent.env.example` 更新

```ini
# 当前要录制/生成的目标页面配置（对应 agent/recorder/targets/ 下的 JSON 文件名）
AGENT_TARGET=risk-warning
# 输出根目录（可选）
# AGENT_DEMO_ROOT=demo-apps/aisecgw-demo
```

## Critical files

- `agent/recorder/target-config.ts` — 新增公共配置模块
- `agent/recorder/targets/risk-warning.json` — 新增风险告警配置
- `agent/recorder/manual-record-page.spec.ts` — 由 `manual-record-risk-warning.spec.ts` 改名+通用化
- `agent/recorder/explore-page.spec.ts` — 由 `explore-risk-warning.spec.ts` 改名+通用化
- `agent/recorder/generate-entity-from-raw.spec.ts` — 内部参数化
- `agent/recorder/generate-spec-from-entity.spec.ts` — 内部参数化
- `agent/recorder/generate-route-and-config.spec.ts` — 内部参数化+route 生成 LLM 化
- `agent.env.example` — 新增 `AGENT_TARGET`

## Verification

1. `npx tsc --noEmit`。
2. 为 `target-config.ts` 补一个 `target-config.spec.ts` 单测，覆盖 `toPascalCase`、路径推导、必填字段校验。
3. 不带 `AGENT_TARGET` 运行 `npx playwright test agent --workers=1 --reporter=list`，确认相关 spec 跳过而非报错。
4. 带 `AGENT_TARGET=risk-warning` 重新跑完整 pipeline（手动录制 → 生成 entity → 生成 spec → 生成 route/config），产物路径与当前一致。
5. 复制一份 `risk-warning.json` 改为其他页面，确认 `generate-route-and-config` 能在新 `{featureSlug}/` 下生成正确命名的产物。

## Risks / open questions

- Route 生成从静态模板改为 LLM 驱动会引入不确定性。缓解：prompt 中显式给出 route 名称、导入路径、步骤骨架；生成后必须跑通 `risk-warning.spec.ts` 才算通过。
- `AGENT_TARGET` 一次只能选一个目标，批量录制是后续任务（见任务 #46）。
- `agent.env` 中已设置的变量不会被 CLI 覆盖（`loadDotEnv` 现有行为），文档中需注明 CLI 优先。
