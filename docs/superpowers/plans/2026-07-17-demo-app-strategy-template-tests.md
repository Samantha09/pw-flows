# demo-app 策略模板测试用例补充 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `demo-apps/aisecgw-demo` 中「防护设置 → 策略模板」页面的占位测试升级为真实冒烟校验，并新增一个最小闭环 CRUD spec（新增 → 搜索 → 删除）。

**Architecture:** 新增独立的 mock 数据文件和 ops 文件，保持 Page Entity 只负责定位器与页面状态断言，ops 文件负责组合业务动作，spec 负责用例编排与清理。模块总路线仅做冒烟级别验证，避免主路线因 CRUD 失败中断。

**Tech Stack:** TypeScript, Playwright, 中文文案常量。

## Global Constraints

- 全部提示词、代码注释、Git 提交信息、日志报错使用中文。
- 变量/函数/类名使用英文，遵循 TypeScript 命名惯例。
- 文件名使用 kebab-case，Page entity 类名以 `Page` 结尾。
- 禁止 `page.goto` 直接跳转目标页，必须通过菜单点击导航。
- 新增/修改代码后运行 `npx tsc --noEmit` 做类型检查。
- 不自动 `git commit` 生成的文件，先生成到工作区供人工 review。

---

## File Structure

| 文件 | 状态 | 职责 |
|------|------|------|
| `demo-apps/aisecgw-demo/data/strategy-template.mock.ts` | 新建 | 策略模板页面文案、表头、测试数据生成器 |
| `demo-apps/aisecgw-demo/modules/protection-setting/strategy-template.page.ts` | 覆盖 | Page Entity：定位器、菜单导航、加载断言、核心操作入口断言 |
| `demo-apps/aisecgw-demo/modules/protection-setting/strategy-template.ops.ts` | 新建 | 业务操作：新增、搜索、断言行存在、删除 |
| `demo-apps/aisecgw-demo/routes/protection-setting/strategy-template.spec.ts` | 新建 | 独立 CRUD 用例：新增模板 → 搜索存在 → 删除清理 |
| `demo-apps/aisecgw-demo/routes/protection-setting/protection-setting.route.ts` | 修改 | 策略模板步骤增加 `expectPrimaryActionsVisible` 断言 |

---

### Task 1: 创建策略模板 mock 数据文件

**Files:**
- Create: `demo-apps/aisecgw-demo/data/strategy-template.mock.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Produces: `strategyTemplateMocks` 常量，供 Page Entity 与 ops 引用。

- [ ] **Step 1: 写入 mock 文件**

```typescript
/** 策略模板列表页（protectionSetting/strategyTemplate）测试数据 */

export const strategyTemplateMocks = {
    /** 页面标题 */
    pageTitle: '策略模板',
    /** 添加按钮文案 */
    addButton: '添加',
    /** 表格列头 */
    columns: {
        templateName: '模板名称',
        templateDesc: '模板描述',
        status: '状态',
        bindAppCount: '绑定应用数',
        createTime: '创建时间',
        operate: '操作',
    } as const,
    /** 弹框标题 */
    addModalTitle: '添加',
    editModalTitle: '编辑',
    /** 表单标签 */
    formLabels: {
        name: '模板名称',
        description: '模板描述',
        bindApp: '绑定应用',
    } as const,
    /** 表单校验提示片段 */
    validation: {
        nameRequired: '请输入',
        duplicateName: '已存在',
    } as const,
    /** 全局提示 */
    toast: {
        addSuccess: '修改成功',
        deleteSuccess: '删除成功',
    } as const,
    /** 生成本次运行唯一模板名称，避免多次运行冲突 */
    testTemplateName: () => `e2e_strategy_template_${Date.now()}`,
    /** 测试模板描述 */
    testTemplateDesc: '自动化测试创建的策略模板',
} as const;
```

- [ ] **Step 2: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

---

### Task 2: 升级策略模板 Page Entity

**Files:**
- Modify: `demo-apps/aisecgw-demo/modules/protection-setting/strategy-template.page.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `strategyTemplateMocks`（Task 1）
- Produces: `ProtectionSettingStrategyTemplatePage` 类，提供 `navigateViaMenu`、`expectLoaded`、`expectPrimaryActionsVisible`、`expectTableColumns`、`isOnPage`。

- [ ] **Step 1: 覆盖 Page Entity 源码**

```typescript
import { expect, type Page, type Locator } from '@playwright/test';
import { clickMenuItemByText } from '../../../../agent/utils/menu';
import { strategyTemplateMocks } from '../../data/strategy-template.mock';

const ASSERT_TIMEOUT = 5_000;
const ACTION_TIMEOUT = 5_000;

/**
 * 防护设置 → 策略模板 页面实体。
 */
export class ProtectionSettingStrategyTemplatePage {
    readonly pageRoot: Locator;
    readonly titleBar: Locator;
    readonly addButton: Locator;
    readonly table: Locator;
    readonly tableBody: Locator;
    readonly searchInput: Locator;
    readonly modal: Locator;
    readonly modalTitle: Locator;
    readonly nameInput: Locator;
    readonly descInput: Locator;
    readonly submitButton: Locator;

    constructor(private readonly page: Page) {
        this.pageRoot = page.locator('.page-risk-strategy');
        this.titleBar = this.pageRoot.locator('.t-commom-titlebar-box, .t-tx-title-bar');
        this.addButton = this.pageRoot.getByRole('button', { name: strategyTemplateMocks.addButton });
        this.table = this.pageRoot.locator('.table-box .ant-table');
        this.tableBody = this.table.locator('.ant-table-tbody');
        this.searchInput = this.pageRoot.locator('.ant-input-search input');
        this.modal = page.locator('.ant-modal-content').filter({ has: page.locator('#name') });
        this.modalTitle = this.modal.locator('.ant-modal-title');
        this.nameInput = this.modal.locator('#name');
        this.descInput = this.modal.locator('#description');
        this.submitButton = this.modal.locator('.ant-modal-footer').getByRole('button').filter({ hasText: /确定|确\s*定/ });
    }

    /** 当前页面是否为策略模板列表页。 */
    isOnPage(): boolean {
        return new URL(this.page.url()).hash.includes('strategyTemplate');
    }

    /** 通过菜单导航进入本页面。 */
    async navigateViaMenu(): Promise<void> {
        await clickMenuItemByText(this.page, '策略模板', ['防护设置']);
    }

    /** 等待页面主要内容加载完成。 */
    async expectLoaded(): Promise<void> {
        await expect(this.page).toHaveURL(/strategyTemplate/, { timeout: ASSERT_TIMEOUT });
        await expect(this.pageRoot).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.titleBar).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.titleBar).toContainText(strategyTemplateMocks.pageTitle, { timeout: ASSERT_TIMEOUT });
        await expect(this.table).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    /** 验证查询/新增等核心操作入口可见。 */
    async expectPrimaryActionsVisible(): Promise<void> {
        await expect(this.addButton).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(this.searchInput).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }

    /** 验证表格列头完整。 */
    async expectTableColumns(): Promise<void> {
        const header = this.table.locator('.ant-table-thead');
        await expect(header.getByText(strategyTemplateMocks.columns.templateName, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.templateDesc, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.status, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.bindAppCount, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.createTime, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await expect(header.getByText(strategyTemplateMocks.columns.operate, { exact: true })).toBeVisible({ timeout: ASSERT_TIMEOUT });
    }
}
```

- [ ] **Step 2: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

---

### Task 3: 创建策略模板业务操作 ops

**Files:**
- Create: `demo-apps/aisecgw-demo/modules/protection-setting/strategy-template.ops.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `ProtectionSettingStrategyTemplatePage`（Task 2）、`strategyTemplateMocks`（Task 1）
- Produces: `addTemplate(page, name, desc)`、`searchTemplateByName(page, name)`、`expectTemplateRowExists(page, name)`、`deleteTemplateIfExists(page, name)`。

- [ ] **Step 1: 写入 ops 文件**

```typescript
import { expect, type Page } from '@playwright/test';
import { ProtectionSettingStrategyTemplatePage } from './strategy-template.page';
import { strategyTemplateMocks } from '../../data/strategy-template.mock';

const ACTION_TIMEOUT = 5_000;
const ASSERT_TIMEOUT = 5_000;
const FORM_TIMEOUT = 5_000;

/** 等待策略模板列表 loading 消失并渲染出数据行或空状态。 */
async function waitForTableReloaded(page: Page): Promise<void> {
    await page.waitForFunction(
        () => document.querySelector('.page-risk-strategy .ant-spin-spinning') === null,
        { timeout: FORM_TIMEOUT }
    );
    const pageObj = new ProtectionSettingStrategyTemplatePage(page);
    await expect(
        pageObj.tableBody.locator('tr.ant-table-row').first().or(
            pageObj.pageRoot.locator('.ant-empty, .ant-table-placeholder').first()
        )
    ).toBeVisible({ timeout: FORM_TIMEOUT });
}

/** 新增策略模板。 */
export async function addTemplate(page: Page, name: string, desc: string): Promise<void> {
    const pageObj = new ProtectionSettingStrategyTemplatePage(page);
    await pageObj.navigateViaMenu();
    await pageObj.expectLoaded();
    await pageObj.addButton.click({ timeout: ACTION_TIMEOUT });
    await expect(pageObj.modal).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await expect(pageObj.modalTitle).toContainText(strategyTemplateMocks.addModalTitle, { timeout: ASSERT_TIMEOUT });
    await pageObj.nameInput.fill(name, { timeout: ACTION_TIMEOUT });
    await pageObj.descInput.fill(desc, { timeout: ACTION_TIMEOUT });
    await pageObj.submitButton.click({ timeout: ACTION_TIMEOUT });
    await expect(pageObj.modal).toHaveCount(0, { timeout: FORM_TIMEOUT });
}

/** 按名称搜索策略模板。 */
export async function searchTemplateByName(page: Page, name: string): Promise<void> {
    const pageObj = new ProtectionSettingStrategyTemplatePage(page);
    if (!pageObj.isOnPage()) {
        await pageObj.navigateViaMenu();
        await pageObj.expectLoaded();
    }
    await pageObj.searchInput.fill(name, { timeout: ACTION_TIMEOUT });
    await pageObj.searchInput.press('Enter');
    await waitForTableReloaded(page);
}

/** 断言列表中存在指定名称的模板行。 */
export async function expectTemplateRowExists(page: Page, name: string): Promise<void> {
    const pageObj = new ProtectionSettingStrategyTemplatePage(page);
    const row = pageObj.tableBody.locator('tr').filter({ hasText: name }).first();
    await expect(row).toBeVisible({ timeout: ASSERT_TIMEOUT });
}

/** 若存在指定名称模板，则删除。 */
export async function deleteTemplateIfExists(page: Page, name: string): Promise<void> {
    const pageObj = new ProtectionSettingStrategyTemplatePage(page);
    await pageObj.navigateViaMenu();
    await pageObj.expectLoaded();
    await pageObj.searchInput.fill(name, { timeout: ACTION_TIMEOUT });
    await pageObj.searchInput.press('Enter');
    await waitForTableReloaded(page);

    const row = pageObj.tableBody.locator('tr').filter({ hasText: name }).first();
    const visible = await row.isVisible().catch(() => false);
    if (!visible) {
        return;
    }

    const deleteLink = row.locator('a.color-high').filter({ hasText: '删除' }).first();
    await deleteLink.click({ timeout: ACTION_TIMEOUT });
    const confirmModal = page.locator('.ant-modal-confirm');
    await expect(confirmModal).toBeVisible({ timeout: ASSERT_TIMEOUT });
    await confirmModal.locator('.ant-modal-confirm-btns').getByRole('button').filter({ hasText: /确定|确\s*定/ }).click({ timeout: ACTION_TIMEOUT });
    await expect(page.getByText(strategyTemplateMocks.toast.deleteSuccess)).toBeVisible({ timeout: FORM_TIMEOUT });
}
```

- [ ] **Step 2: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

---

### Task 4: 创建策略模板 CRUD spec

**Files:**
- Create: `demo-apps/aisecgw-demo/routes/protection-setting/strategy-template.spec.ts`
- Test: `npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/strategy-template.spec.ts --workers=1 --reporter=list`

**Interfaces:**
- Consumes: `login`（现有）、`addTemplate`、`searchTemplateByName`、`expectTemplateRowExists`、`deleteTemplateIfExists`（Task 3）、`strategyTemplateMocks`（Task 1）
- Produces: 可独立运行的策略模板 CRUD 测试用例。

- [ ] **Step 1: 写入 spec 文件**

```typescript
/**
 * 策略模板 CRUD 用例（demo-app 版）。
 */
import { test } from '../../../../fixtures';
import { login } from '../../modules/_shared/auth';
import {
    addTemplate,
    deleteTemplateIfExists,
    expectTemplateRowExists,
    searchTemplateByName,
} from '../../modules/protection-setting/strategy-template.ops';
import { strategyTemplateMocks } from '../../data/strategy-template.mock';

const templateName = strategyTemplateMocks.testTemplateName();
const templateDesc = strategyTemplateMocks.testTemplateDesc;

test.describe('策略模板', () => {
    test.describe.configure({ mode: 'serial', timeout: 300_000 });

    test.beforeAll(async ({ page }) => {
        await login(page);
    });

    test('新增策略模板并出现在列表', async ({ page }) => {
        await addTemplate(page, templateName, templateDesc);
        await searchTemplateByName(page, templateName);
        await expectTemplateRowExists(page, templateName);
    });

    test.afterAll(async ({ page }) => {
        await deleteTemplateIfExists(page, templateName);
    });
});
```

- [ ] **Step 2: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 3: 运行该 spec（可选，需测试环境）**

Run: `npx playwright test demo-apps/aisecgw-demo/routes/protection-setting/strategy-template.spec.ts --workers=1 --reporter=list`
Expected: 用例通过或按当前环境状态输出失败日志。

---

### Task 5: 增强模块总路线的冒烟断言

**Files:**
- Modify: `demo-apps/aisecgw-demo/routes/protection-setting/protection-setting.route.ts`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `ProtectionSettingStrategyTemplatePage.expectPrimaryActionsVisible`（Task 2）
- Produces: 模块总路线中对策略模板页面的冒烟验证增强为「进入页面 → 等待加载 → 核心操作入口可见」。

- [ ] **Step 1: 修改策略模板步骤**

找到 `protection-setting.route.ts` 中如下代码：

```typescript
    await test.step('进入策略模板页', async () => {
        const pageObj = new ProtectionSettingStrategyTemplatePage(page);
        await pageObj.navigateViaMenu();
        await pageObj.expectLoaded();
    });
```

替换为：

```typescript
    await test.step('进入策略模板页', async () => {
        const pageObj = new ProtectionSettingStrategyTemplatePage(page);
        await pageObj.navigateViaMenu();
        await pageObj.expectLoaded();
        await pageObj.expectPrimaryActionsVisible();
    });
```

- [ ] **Step 2: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

---

### Task 6: 全量类型检查与收尾

**Files:**
- 全部 4 个新建/修改文件
- Test: `npx tsc --noEmit`

- [ ] **Step 1: 全量类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 2: 检查是否引入未使用导入**

Run: `npx tsc --noEmit`（TypeScript 已包含 `noUnusedLocals` 等严格检查）
Expected: 无 `... is declared but never used` 错误。

---

## Self-Review

**1. Spec coverage:**
- 创建 mock 数据文件：Task 1。
- 升级 Page Entity：Task 2。
- 创建业务操作 ops：Task 3。
- 创建 CRUD spec：Task 4。
- 增强模块总路线冒烟：Task 5。
- 类型检查：每个 Task 均包含。

**2. Placeholder scan:**
- 无 TBD/TODO/"implement later"/"add appropriate error handling" 等占位描述。
- 每个代码步骤均给出完整源码。

**3. Type consistency:**
- `ProtectionSettingStrategyTemplatePage` 在 Task 2 中定义，Task 3 与 Task 4 中引用名称一致。
- `strategyTemplateMocks` 在 Task 1 中定义，Task 2/3/4 中引用名称一致。
- ops 函数签名 `addTemplate(page: Page, name: string, desc: string)` 与 spec 中调用一致。
