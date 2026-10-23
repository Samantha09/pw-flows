# 表单结构发现（discovery spec）方法论

## 背景

多个模块（API合规内置模板、数据脱敏/泄露、账号安全 API越权、LLM应用角色、账号主体）都用
"手写探针 spec" 做表单结构发现：先探明真实 DOM 结构，再写 config 驱动的 CRUD/触发用例。
本文沉淀探针的写法与决策规则。实证案例见各模块教训文档与 `antd-select-dropdown-handling.md`。

## 探针定位

- **独立 spec、只读、不入主路线**：弹窗一律「取消」关闭不保存，抽屉关回不提交；
- 结果**分段落盘** `logs/*.json`（gitignored）——探针可能中途崩，每探完一段就写一次文件；
- 探针文件放被探模块的 routes 目录，命名 `*-discovery.spec.ts`，用完可删（产物在 logs）。

## dump 三件套（模板代码）

1. `dumpModalStructure`：逐 `.ant-form-item` 抽 label/必填标记/控件类型
   （textarea → inputNumber → select → radio → checkbox → switch → input 优先级判断，
   select 内 input 要排除）+ footer 按钮；**必须带可见性过滤**（`offsetParent`，
   隐藏 form-item 是常态，见 `antd-select-dropdown-handling.md` #5）；
   **还要带可编辑性**（`disabled`/`readonly`）——可见 ≠ 可填：API越权弹窗的
   「规则描述」是产品预填只读 textarea（`<textarea disabled>`），2026-07-22 探针
   只查可见性就把它配成待填字段，路线实跑 fill 死等 editable 超时；
2. `dumpSelectOptions`：逐个开下拉抽选项（普通 select 与 TreeSelect 双形态，
   选项 class 并集），**收起只能点 `.ant-modal-title`**，跳过隐藏 select 并标注；
3. `cancelVisibleModal`：优先「取 消」按钮，兜底 `.ant-modal-close`，**不用 Escape**。

## 交互顺序与覆盖

- 先静态 dump（不开下拉），再交互 dump（开下拉/选中值）——分开记录；
- 「添加」入口两级回退：抽屉内「添加」→ 页面级「添加」（数据脱敏无抽屉，只有页面级）；
- **逐行探**：同 tab 不同风险行的弹窗字段可以不同（泄露 OCR 行多必填「核心数据标签」），
  只探首行就配全量必然翻车；
- 配置字段顺序 = 表单视觉顺序（级联字段的前提先填）；有 codegen 演示时**先对齐演示
  的点击集合**（那是最小充分集合），要加演示之外的字段必须有 dump 证据证明可编辑；
- 探针的交互要**按引擎真实填写顺序**来，别做引擎不会做的操作（如重复开合同一下拉）。

## 结果判读与降级

- 探针产物**人工 review 后再写 config**，别直接复制（隐藏字段、图标后缀等要清洗）;
- 抽屉无「添加/新增」入口 / 弹窗只读无提交按钮 → 走降级：结构 smoke + 日志标注，
  不硬造规则（plan 降级条款）；
- 选项为空的排查顺序：**可见性 → 前置级联字段 → 选项 class 并集 → 异步轮询**。

## 回放门：config 写完必过（用户约定 2026-07-22）

**dump 只负责发现字段清单和 id，不负责推断「能不能填」——可填性由回放实证。**

新表单类型的 config 写完后，先跑「回放探针」再进路线：开弹窗 → 按 config 逐字段填写 →
提交 → 断言新行出现 → 当场删除。30 秒内暴露字段级问题（disabled/选择器/级联），
不进 2 分钟的路线实跑排错。实证：API越权 规则描述 disabled 坑，整跑路线反复暴露；
回放探针 16s 一次定位并验证修复。路线实跑只验证集成（导航/开关/流量/告警），
不再承担字段级排错。探针模板见 `account-security-overreach-form-repro.spec.ts`
（用完可删，模式保留）。

## 升级规则：3 次失败 → codegen（用户约定 2026-07-22）

探针自身交互**重试 3 次仍失败，停止猜测**，直接请用户 codegen 真人演示：

```bash
npx playwright codegen --ignore-https-errors --target javascript -o logs/<slug>.mjs <控制台URL>
osascript -e 'tell application "Chromium" to activate'   # 提到前台
```

产物包含真实选择器（`select#prefixMethod` 这类探针漏抽的 id）、`getByRole('option')`
定位、选项完整文本（含「图标: check」后缀）与**真实点击顺序**——一次演示顶三轮探针。
注意：自签证书必须带 `--ignore-https-errors`（不带则初始导航崩溃，窗口都不弹）；
用户关闭浏览器 + Inspector 两个窗口后产物才落盘。

## 一页流程

```
登录 → 菜单导航到目标页（禁 page.goto 直达，探针可放宽但产物要标）→
逐行开抽屉/弹窗 → dumpModalStructure（可见性+可编辑性）→ dumpSelectOptions → 取消 →
分段落盘 → 人工 review → 写 config（字段带 id 优先、顺序=视觉顺序/演示顺序）→
回放探针验证（开弹窗→填写→提交→删除，必过）→
CRUD 实跑验证 → 教训回写本文档
```
