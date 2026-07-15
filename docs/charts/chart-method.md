# HTML/SVG + Playwright 生成高清图表方法

> 适用场景：需要把数据图表导出为高清 PNG/SVG，放入 PPT、文档或报告。
> 优势：纯代码驱动、矢量可缩放、配色可验证、输出分辨率可控。

## 核心思路

不依赖 Excel、ECharts、matplotlib 等外部工具，而是：

1. 用 **HTML + 内联 SVG + 少量 JS** 绘制图表；
2. 用 **Playwright（Chromium）** 打开该 HTML 并截图导出 PNG；
3. 通过 `deviceScaleFactor: 2`（或更高）生成 Retina 高清图。

这样得到的 PNG 文字和图形边缘锐利，可直接用于 PPT；同时保留 HTML 源文件，方便后续修改数据或样式。

---

## 工具链

- **Playwright**（已在本项目 `devDependencies` 中）：用于无头浏览器渲染和截图。
- **dataviz skill 的 `validate_palette.js`**：校验分类配色是否满足色盲安全和对比度要求。
- **纯 HTML/SVG/JS**：无额外图表库依赖，文件可离线打开。

---

## 标准 workflow

### 1. 提取数据

从原始报告/日志/Markdown 中整理出需要可视化的数据，例如：

```js
const data = {
  backend: { total: 474587, added: 90157, deleted: 42058, net: 48099 },
  frontend: { total: 260979, added: 12654, deleted: 3265, net: 9389 }
};
```

### 2. 确定图表形式

根据数据任务选择图表类型：

| 数据任务 | 推荐图表 |
|---------|---------|
| 数值大小比较 | 柱状图 / 条形图 |
| 占比 / 构成 | 堆叠柱状图 / 水平条形图 |
| 前后端/多组对比 | 分组柱状图 / 分组条形图 |
| 趋势变化 | 折线图 |

**反例**：不要把“代码总行数”和“提交次数”画在同一张图的双 Y 轴上；如果度量不同，拆成两张小图或使用统一索引。

### 3. 选择并验证配色

从 dataviz skill 的参考调色板中选取分类色：

```
#2a78d6 蓝
#1baf7a 青绿
#eda100 黄
#008300 绿
#4a3aa7 紫
#e34948 红
#e87ba4 洋红
#eb6834 橙
```

运行校验脚本（在 dataviz skill 目录下）：

```bash
cd /private/tmp/claude-501/bundled-skills/2.1.205/395f94e7f861e9805aa7d6d7ab5bade3/dataviz
node scripts/validate_palette.js "#2a78d6,#1baf7a,#eda100" --mode light
```

必须看到 `ALL CHECKS PASS` 才继续。若出现 `WARN`（如对比度不足），需确保图表上有直接数值标签作为辅助编码。

### 4. 编写 HTML/SVG 图表

创建一个固定尺寸的 HTML 文件，例如 `1600×900`（适合 16:9 PPT）。

结构要点：

- `<svg viewBox="0 0 1600 900">` 保证缩放不失真；
- 使用 `<rect>` 画柱/条形，`<text>` 加标签，`<line>` 画轴/网格；
- 用 JS 根据数据动态计算 bar 的 `x/y/width/height`，避免手写大量坐标；
- 标题、副标题、图例、数据来源齐全，但如用户要求“只要图”，可去掉顶部文字说明。

### 5. 导出高清 PNG

用 Playwright 脚本截图：

```js
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 2,  // 2× Retina，输出 3200×1800
  });
  await page.goto('file:///absolute/path/to/chart.html');
  await page.waitForTimeout(500);
  await page.screenshot({
    path: 'chart.png',
    fullPage: false,
  });
  await browser.close();
})();
```

运行：

```bash
node screenshot.js
```

### 6. 视觉检查

打开 PNG 检查：

- 文字无截断、无重叠；
- 柱子/条形间距均匀；
- 图例与颜色对应正确；
- 整体在 PPT 中是否足够清晰。

如不够清晰，提高 `deviceScaleFactor` 到 `3` 或 `4`，或增大 `viewport` 尺寸。

---

## 可复用模板

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<style>
  body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }
  .figure { width: 1600px; height: 900px; background: #fff; }
</style>
</head>
<body>
<div class="figure">
  <svg id="chart" width="1600" height="900" viewBox="0 0 1600 900"></svg>
</div>
<script>
const data = [
  { label: 'A', value: 120 },
  { label: 'B', value: 200 },
];
const svg = document.getElementById('chart');
// ... 根据数据绘制 SVG ...
</script>
</body>
</html>
```

---

## 实际案例

本方法已用于生成：

- `docs/charts/2026-Q2-示例用户名-code-stats.html` / `.png`
- `docs/flowcharts/test-case-data-flow.html` / `.png`

---

## 注意事项

1. **不要双 Y 轴**：不同量纲的数据拆成两张图，不要用左右两个 Y 轴。
2. **颜色跟随实体**：例如“后端”始终用蓝色，“前端”始终用绿色，不要在不同图里互换。
3. **直接标签是辅助编码**：如果某颜色对比度刚达标，必须在柱子上写数值。
4. **截图前等待渲染**：复杂图表用 `page.waitForTimeout(500)` 确保 SVG/JS 已渲染完成。
5. **路径用绝对路径**：`page.goto('file:///absolute/path/...')` 避免相对路径解析错误。
