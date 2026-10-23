# 测试用例数据流流程图实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 创建 `docs/flowcharts/test-case-data-flow.html`，用单文件 HTML/SVG 流程图说明测试用例数据来源、自动生成、执行与报告采集的完整链路。

**Architecture:** 采用横向 4 阶段 SVG 流程图，阶段用通过验证的分类色区分，节点为圆角矩形，箭头带方向标记；文件为纯静态 HTML，无外部依赖。

**Tech Stack:** HTML5、内联 SVG、内联 CSS。

## Global Constraints

- 文件路径：`docs/flowcharts/test-case-data-flow.html`
- 配色需通过 dataviz skill 的 `scripts/validate_palette.js` 验证。
- 不引入额外依赖；单文件可离线浏览器打开。
- 不改动现有测试代码或 reporter。
- 中文标签，与项目现有命名一致。

---

### Task 1: 验证流程图配色

**Files:**
- 读取：`docs/superpowers/specs/2026-07-14-test-case-data-flow-design.md`
- 无新增/修改文件

**Interfaces:**
- Consumes: 设计文档中指定的绿/红/琥珀/蓝四色
- Produces: 验证通过报告

- [ ] **Step 1: 运行 palette 验证脚本**

```bash
cd /private/tmp/claude-501/bundled-skills/2.1.205/395f94e7f861e9805aa7d6d7ab5bade3/dataviz
node scripts/validate_palette.js "#0ca30c,#d03b3b,#b47a00,#2a78d6" --mode light
```

- [ ] **Step 2: 确认输出**

Expected: `ALL CHECKS PASS`（已预跑通过，CVD separation >= 12）。

---

### Task 2: 创建 HTML/SVG 流程图文件

**Files:**
- Create: `docs/flowcharts/test-case-data-flow.html`

**Interfaces:**
- Consumes: 设计文档中的 4 阶段结构、节点文案、箭头关系
- Produces: 可渲染的 HTML/SVG 流程图文件

- [ ] **Step 1: 写入完整 HTML 文件**

Create `docs/flowcharts/test-case-data-flow.html` with the following complete content:

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>测试用例数据流与自动生成</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  :root {
    --text: #1f2937;
    --muted: #6b7280;
    --bg: #f5f6fa;
    --card: #ffffff;
    --border: #e5e7eb;
    --green: #0ca30c;
    --red: #d03b3b;
    --amber: #b47a00;
    --blue: #2a78d6;
  }
  body {
    font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    background: var(--bg);
    color: var(--text);
    padding: 24px;
    line-height: 1.5;
  }
  header { max-width: 1200px; margin: 0 auto 16px; }
  h1 { font-size: 20px; font-weight: 600; }
  p.desc { color: var(--muted); font-size: 13px; margin-top: 6px; }
  .chart-wrap {
    max-width: 1200px;
    margin: 0 auto;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 20px;
    overflow-x: auto;
  }
  svg { display: block; min-width: 1160px; }
  .legend {
    max-width: 1200px;
    margin: 16px auto 0;
    display: flex;
    gap: 20px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--muted);
  }
  .legend-item { display: flex; align-items: center; gap: 6px; }
  .legend-dot { width: 10px; height: 10px; border-radius: 2px; }
</style>
</head>
<body>
<header>
  <h1>🧪 测试用例数据流与自动生成</h1>
  <p class="desc">说明 pw-flows 中测试数据如何进入配置、如何自动生成用例、如何执行，以及结果如何汇总到 HTML 报告。</p>
</header>
<div class="chart-wrap">
<svg viewBox="0 0 1160 640" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto" markerUnits="strokeWidth">
      <path d="M0,0 L0,6 L9,3 z" fill="#6b7280"/>
    </marker>
  </defs>

  <!-- 阶段背景 -->
  <g class="stages">
    <rect x="10" y="40" width="270" height="560" rx="8" fill="#eff6ff" stroke="#2a78d6" stroke-width="2"/>
    <rect x="300" y="40" width="270" height="560" rx="8" fill="#f0fdf4" stroke="#0ca30c" stroke-width="2"/>
    <rect x="590" y="40" width="270" height="560" rx="8" fill="#fffbeb" stroke="#b47a00" stroke-width="2"/>
    <rect x="880" y="40" width="270" height="560" rx="8" fill="#fef2f2" stroke="#d03b3b" stroke-width="2"/>

    <text x="145" y="68" text-anchor="middle" font-size="14" font-weight="600" fill="#2a78d6">1. 数据与配置源</text>
    <text x="435" y="68" text-anchor="middle" font-size="14" font-weight="600" fill="#0ca30c">2. 用例自动生成</text>
    <text x="725" y="68" text-anchor="middle" font-size="14" font-weight="600" fill="#b47a00">3. 测试执行</text>
    <text x="1015" y="68" text-anchor="middle" font-size="14" font-weight="600" fill="#d03b3b">4. 结果采集与报告</text>
  </g>

  <!-- 节点：数据与配置源 -->
  <g class="nodes">
    <rect x="35" y="100" width="220" height="64" rx="6" fill="#ffffff" stroke="#2a78d6" stroke-width="1.5"/>
    <text x="145" y="128" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">maf/config/*.json</text>
    <text x="145" y="150" text-anchor="middle" font-size="11" fill="#6b7280">conditionTestCases / 规则模板</text>

    <rect x="35" y="210" width="220" height="64" rx="6" fill="#ffffff" stroke="#2a78d6" stroke-width="1.5"/>
    <text x="145" y="238" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">maf/data/*.mock.ts</text>
    <text x="145" y="260" text-anchor="middle" font-size="11" fill="#6b7280">类型 / runId / 固定资源名</text>

    <rect x="35" y="320" width="220" height="64" rx="6" fill="#ffffff" stroke="#2a78d6" stroke-width="1.5"/>
    <text x="145" y="348" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">fixtures.ts</text>
    <text x="145" y="370" text-anchor="middle" font-size="11" fill="#6b7280">共享 sharedContext / sharedPage</text>
  </g>

  <!-- 节点：用例自动生成 -->
  <g class="nodes">
    <rect x="325" y="100" width="220" height="64" rx="6" fill="#ffffff" stroke="#0ca30c" stroke-width="1.5"/>
    <text x="435" y="128" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">*.spec.ts 读取 JSON</text>
    <text x="435" y="150" text-anchor="middle" font-size="11" fill="#6b7280">如 basic-access-control-conditions</text>

    <rect x="325" y="210" width="220" height="64" rx="6" fill="#ffffff" stroke="#0ca30c" stroke-width="1.5"/>
    <text x="435" y="238" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">conditionTestCases.forEach</text>
    <text x="435" y="260" text-anchor="middle" font-size="11" fill="#6b7280">动态注册 test()</text>

    <rect x="325" y="320" width="220" height="64" rx="6" fill="#ffffff" stroke="#0ca30c" stroke-width="1.5"/>
    <text x="435" y="348" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">{{DYNAMIC}} 占位符解析</text>
    <text x="435" y="370" text-anchor="middle" font-size="11" fill="#6b7280">priority / runId / 规则名</text>

    <rect x="325" y="430" width="220" height="64" rx="6" fill="#ffffff" stroke="#0ca30c" stroke-width="1.5"/>
    <text x="435" y="458" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">ops / page 调用</text>
    <text x="435" y="480" text-anchor="middle" font-size="11" fill="#6b7280">执行 CRUD 原子操作</text>
  </g>

  <!-- 节点：测试执行 -->
  <g class="nodes">
    <rect x="615" y="100" width="220" height="64" rx="6" fill="#ffffff" stroke="#b47a00" stroke-width="1.5"/>
    <text x="725" y="128" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">Playwright 调度</text>
    <text x="725" y="150" text-anchor="middle" font-size="11" fill="#6b7280">按 spec / route 执行</text>

    <rect x="615" y="210" width="220" height="64" rx="6" fill="#ffffff" stroke="#b47a00" stroke-width="1.5"/>
    <text x="725" y="238" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">routes 编排</text>
    <text x="725" y="260" text-anchor="middle" font-size="11" fill="#6b7280">只写顺序，不写细节</text>

    <rect x="615" y="320" width="220" height="64" rx="6" fill="#ffffff" stroke="#b47a00" stroke-width="1.5"/>
    <text x="725" y="348" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">ops 原子操作</text>
    <text x="725" y="370" text-anchor="middle" font-size="11" fill="#6b7280">add / delete / enable</text>

    <rect x="615" y="430" width="220" height="64" rx="6" fill="#ffffff" stroke="#b47a00" stroke-width="1.5"/>
    <text x="725" y="458" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">pages 页面对象</text>
    <text x="725" y="480" text-anchor="middle" font-size="11" fill="#6b7280">封装选择器与断言</text>

    <rect x="615" y="540" width="220" height="40" rx="6" fill="#ffffff" stroke="#b47a00" stroke-width="1.5"/>
    <text x="725" y="565" text-anchor="middle" font-size="12" font-weight="600" fill="#1f2937">stdout 命中日志</text>
  </g>

  <!-- 节点：结果采集与报告 -->
  <g class="nodes">
    <rect x="905" y="100" width="220" height="64" rx="6" fill="#ffffff" stroke="#d03b3b" stroke-width="1.5"/>
    <text x="1015" y="128" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">reporting/reporter.ts</text>
    <text x="1015" y="150" text-anchor="middle" font-size="11" fill="#6b7280">Reporter 生命周期钩子</text>

    <rect x="905" y="210" width="220" height="64" rx="6" fill="#ffffff" stroke="#d03b3b" stroke-width="1.5"/>
    <text x="1015" y="238" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">report-data.json</text>
    <text x="1015" y="260" text-anchor="middle" font-size="11" fill="#6b7280">结构化运行数据</text>

    <rect x="905" y="320" width="220" height="64" rx="6" fill="#ffffff" stroke="#d03b3b" stroke-width="1.5"/>
    <text x="1015" y="348" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">index.html</text>
    <text x="1015" y="370" text-anchor="middle" font-size="11" fill="#6b7280">单文件离线报告</text>

    <rect x="905" y="430" width="220" height="64" rx="6" fill="#ffffff" stroke="#d03b3b" stroke-width="1.5"/>
    <text x="1015" y="458" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2937">图表可视化</text>
    <text x="1015" y="480" text-anchor="middle" font-size="11" fill="#6b7280">环形图 / 分组柱状图 / TOP10</text>
  </g>

  <!-- 箭头 -->
  <g class="edges" stroke="#6b7280" stroke-width="1.5" fill="none" marker-end="url(#arrow)">
    <!-- 阶段 1 → 2 -->
    <path d="M255 132 L325 132"/>
    <path d="M255 242 C290 242 290 132 325 132"/>
    <path d="M255 352 C290 352 290 132 325 132"/>

    <!-- 阶段 2 内部 -->
    <path d="M435 164 L435 210"/>
    <path d="M435 274 L435 320"/>
    <path d="M435 384 L435 430"/>

    <!-- 阶段 2 → 3 -->
    <path d="M545 462 L615 462"/>

    <!-- 阶段 3 内部 -->
    <path d="M725 164 L725 210"/>
    <path d="M725 274 L725 320"/>
    <path d="M725 384 L725 430"/>
    <path d="M725 494 L725 540"/>

    <!-- 阶段 3 → 4 -->
    <path d="M835 560 L905 132"/>

    <!-- 阶段 4 内部 -->
    <path d="M1015 164 L1015 210"/>
    <path d="M1015 274 L1015 320"/>
    <path d="M1015 384 L1015 430"/>
  </g>
</svg>
</div>

<div class="legend">
  <div class="legend-item"><span class="legend-dot" style="background:#2a78d6"></span>数据与配置</div>
  <div class="legend-item"><span class="legend-dot" style="background:#0ca30c"></span>自动生成</div>
  <div class="legend-item"><span class="legend-dot" style="background:#b47a00"></span>测试执行</div>
  <div class="legend-item"><span class="legend-dot" style="background:#d03b3b"></span>结果报告</div>
</div>
</body>
</html>
```

- [ ] **Step 2: 确认文件写入成功**

Run: `ls -la docs/flowcharts/test-case-data-flow.html`
Expected: 文件存在且大小 > 0。

---

### Task 3: 验证渲染与可读性

**Files:**
- Read: `docs/flowcharts/test-case-data-flow.html`

**Interfaces:**
- Consumes: 刚创建的 HTML 文件
- Produces: 视觉检查结果

- [ ] **Step 1: 静态语法检查**

Run: `npx --yes html-validate docs/flowcharts/test-case-data-flow.html` 或手动用浏览器打开。
Expected: 无解析错误，SVG 完整显示。

- [ ] **Step 2: 人工视觉检查**

打开 `docs/flowcharts/test-case-data-flow.html`，确认：
- 4 个阶段标题清晰可读；
- 所有节点文字无截断、无重叠；
- 箭头方向正确，无交叉混乱；
- 图例与阶段颜色一致。

- [ ] **Step 3: 提交文件（如用户要求）**

```bash
git add docs/flowcharts/test-case-data-flow.html docs/superpowers/specs/2026-07-14-test-case-data-flow-design.md docs/superpowers/plans/2026-07-14-test-case-data-flow-plan.md
git commit -m "docs: 添加测试用例数据流与自动生成流程图"
```

---

## Self-Review

- **Spec coverage:** 4 阶段结构（数据与配置源、自动生成、执行、报告采集）均在 Task 2 的 HTML 中实现；配色验证在 Task 1 中覆盖；渲染检查在 Task 3 中覆盖。
- **Placeholder scan:** 无 TBD/TODO；HTML 为完整可运行代码。
- **Type consistency:** 不适用（纯静态 HTML/SVG）。
