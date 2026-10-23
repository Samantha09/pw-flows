# 设计文档：用户手动录制模式

## 背景

在 `pw-flows` 的 Agent 录制探索中，尝试过让 LLM 自动决策页面操作并递归探索抽屉/弹窗。实际运行中发现两个问题：

1. **无意义滚动**：LLM 在页面元素较多或不确定下一步时，频繁选择 `scroll` 操作，导致大量截图都是滚动状态。
2. **回放过于简单**：自动探索生成的 `risk-warning.rec.ts` 动作数少，未能覆盖真实业务中需要点击的 Tab、高级检索、表单填写等路径。

因此改为**用户手动录制模式**：Agent 只负责登录并打开目标菜单页面，真正的点击、填写、Tab 切换由测试人员在浏览器中完成，完成后按 Enter 结束录制。录到的动作再喂给现有生成器，产出 maf 风格的 page entity、spec、route 和 config module。

## 目标

- 让熟悉业务的人直接操作页面，生成高质量录制数据。
- 录制结果自动转换为可维护的 Playwright 测试产物。
- 产物结构遵循 maf 约定：
  - Page entity 类名以 `Page` 结尾；
  - Route 函数以 `run` 开头；
  - 页面内导航通过 `navigateViaMenu()` 完成，禁止直接 `page.goto` 内部 hash URL；
  - Config module 描述用例分组与参数。

## 整体流程

```
┌─────────────────────────────────────────────────────────────┐
│  manual-record-risk-warning.spec.ts                          │
│  1. 登录                                                     │
│  2. 通过菜单进入「实时防护 → 风险告警」                       │
│  3. 启动 recorder，提示用户操作                              │
│  4. 阻塞等待用户按 Enter                                     │
│  5. 停止 recorder，写入 raw 产物                             │
└──────────────────────────┬──────────────────────────────────┘
                           │ raw .rec.ts + .dom.json
                           ▼
┌─────────────────────────────────────────────────────────────┐
│  generate-entity-from-raw.spec.ts                            │
│  读取 raw 产物，调用 LLM 生成 page entity                    │
└──────────────────────────┬──────────────────────────────────┘
                           │ risk-warning.page.ts
                           ▼
┌─────────────────────────────────────────────────────────────┐
│  generate-spec-from-entity.spec.ts                           │
│  读取 page entity，生成冒烟测试 spec                         │
└──────────────────────────┬──────────────────────────────────┘
                           │ risk-warning.generated.spec.ts
                           ▼
┌─────────────────────────────────────────────────────────────┐
│  generate-route-and-config.spec.ts                           │
│  读取 entity + spec，生成 route 与 config module             │
└──────────────────────────┬──────────────────────────────────┘
                           │ risk-warning.route.ts / config.json / spec.ts
```

## 关键设计决策

### 1. Agent 只开窗口，不决策操作

与自动探索版本最大的区别是：本模式没有 `exploreContext()` 循环，没有 LLM 动作决策。Agent 完成登录和菜单导航后，把控制权交还给用户。

```ts
await clickMenuItemByText(page, '风险告警', ['实时防护']);
await waitForContentLoaded(page);
console.log('已打开「实时防护 → 风险告警」页面并开始录制。');
console.log('请在浏览器中完成操作，操作完成后请按 Enter 键结束录制。');
await waitForEnter();
```

### 2. 结束信号：终端按 Enter

手动录制是交互式用法，选择最简单的 `process.stdin.once('data', ...)` 阻塞等待。该方式在 CI 中不可用，但手动录制本身不会跑在 CI 中。

### 3. 截图统一放到 `debug/` 子目录

登录前截图、页面加载后截图均写入 `generated/raw/debug/`，避免与 `realtime-protection/` 下的正式产物混在一起。

### 4. DOM 快照采用简单采集

手动录制结束时只需要当前页面的 DOM，不需要递归抽屉/弹窗。使用 `extractDomInfo` 即可，保留 `selector` 和 `bbox` 供 LLM 生成 page entity 时使用。

### 5. 产物路径与命名

| 产物 | 路径 |
|------|------|
| 原始录制脚本 | `demo-apps/aisecgw-demo/generated/raw/realtime-protection/risk-warning.manual.rec.ts` |
| DOM 快照 | `demo-apps/aisecgw-demo/generated/raw/realtime-protection/risk-warning.manual.dom.json` |
| Page entity | `demo-apps/aisecgw-demo/generated/pages/realtime-protection/risk-warning.page.ts` |
| 冒烟 spec | `demo-apps/aisecgw-demo/generated/specs/risk-warning.spec.ts` |
| Route | `demo-apps/aisecgw-demo/generated/routes/risk-warning.route.ts` |
| Config | `demo-apps/aisecgw-demo/generated/routes/risk-warning.config.json` |
| 入口 spec | `demo-apps/aisecgw-demo/generated/routes/risk-warning.spec.ts` |

### 6. 生成器输入来源调整

现有生成器原本读取自动探索产物。本模式需要让它们能够读取手动录制产物：

- `generate-entity-from-raw.spec.ts`：优先读取 `risk-warning.manual.dom.json` / `risk-warning.manual.rec.ts`，回退到自动探索产物。
- `generate-spec-from-entity.spec.ts` 与 `generate-route-and-config.spec.ts`：保持按 page entity 生成，不受录制方式影响。

## 风险与缓解

| 风险 | 缓解 |
|------|------|
| 用户忘记按 Enter | 提示信息明确说明；录制过程中页面保持打开 |
| 用户操作期间页面跳转 | `page-recorder` Node 侧缓存保留动作 |
| 手动录制覆盖不到所有元素 | page entity 生成时可补充当前页面 DOM 中的可见元素 |
| 多个手动录制用例冲突 | 保持 `--workers=1` |
| 产物仍出现内部 hash goto | 生成 prompt 中强制要求 `navigateViaMenu()` |

## 验证标准

1. `npx tsc --noEmit` 通过。
2. 运行 `manual-record-risk-warning.spec.ts`，用户操作后按 Enter，产物写入正确。
3. 依次运行三个生成器，产物类名、函数名、导航方式符合 maf 约定。
4. 生成的 `risk-warning.spec.ts` 能单独跑通。
