/**
 * 禅道提 Bug 单操作（动作层；定位器见 pages/bug-create.page.ts 实体）。
 * 原始录制：zentao/raw/bug-create-flow.ts。
 * 前置：内部调用 ensureZentaoLoggedIn，调用方无需关心登录。
 */
import { expect, type Page } from '@playwright/test';
import { BugCreatePageEntity, bugCreateUrl } from './pages/bug-create.page';
import { BugViewPageEntity, bugViewUrl } from './pages/bug-view.page';
import { resolveBugParams, type BugCreateParams } from '../../data/bug.mock';
import { ensureZentaoLoggedIn } from '../_shared/auth';
import { ZENTAO_BASE_URL } from '../_shared/pages/login.page';
import { zentaoConfig } from '../../zentao.config';

const ACTION_TIMEOUT = 8_000;
const FORM_TIMEOUT = 15_000;

/** 打开提单表单页（直达 URL 已带产品/项目参数）并等待 iframe 内表单就绪 */
async function openBugCreateForm(page: Page, entity: BugCreatePageEntity) {
    if (!page.url().includes('bug-create-')) {
        await page.goto(bugCreateUrl(), { waitUntil: 'domcontentloaded' });
    }
    await expect(entity.titleInput).toBeVisible({ timeout: FORM_TIMEOUT });
    await expect(entity.stepsEditor).toBeVisible({ timeout: FORM_TIMEOUT });
}

/** 填写重现步骤：富文本编辑器，先点模板文本聚焦，再整体替换内容 */
async function fillSteps(entity: BugCreatePageEntity, steps: string) {
    await entity.stepsEditor.click({ timeout: ACTION_TIMEOUT });
    // fill 对 contenteditable 段落生效（录制验证过）
    await entity.stepsEditor.fill(steps, { timeout: ACTION_TIMEOUT });
}

/** 选择指派人：「当前指派」是 zui picker（非普通 textbox）——
 *  从分组文本读出当前值（形如 X:示例用户）→ 点击打开 → 同名输入框搜关键字 → 点候选链接 */
async function selectAssignee(entity: BugCreatePageEntity, assignee: string) {
    const keyword = assignee.replace(/^[A-Z]:/, '');
    const group = entity.formGroup('当前指派');
    await expect(group).toBeVisible({ timeout: ACTION_TIMEOUT });
    const groupText = await group.innerText();
    if (groupText.includes(assignee)) {
        return; // 已是目标指派人
    }
    const current = groupText.match(/[A-Z]:[^\s]+/)?.[0];
    if (!current) {
        throw new Error(`未识别当前指派人（分组文本：${groupText.replace(/\s+/g, ' ')}）`);
    }
    await group.getByText(current).click({ timeout: ACTION_TIMEOUT });
    const input = entity.qaFrame.getByRole('textbox', { name: current });
    await input.fill(keyword, { timeout: ACTION_TIMEOUT });
    await entity.assigneeOption(assignee).click({ timeout: ACTION_TIMEOUT });
}

/** 在 zui picker 分组里选指定选项：打开下拉 → 点精确文本项 → Esc 关闭浮层 */
async function selectPickerOption(
    page: Page,
    entity: BugCreatePageEntity,
    label: string,
    option: string
) {
    const group = entity.formGroup(label);
    await expect(group).toBeVisible({ timeout: ACTION_TIMEOUT });
    if ((await group.innerText()).includes(option)) {
        return; // 已选中
    }
    await group.locator('.pick, .picker, [class*="pick"]').first().click({ timeout: ACTION_TIMEOUT });
    const item = entity.pickOption(option);
    await expect(item).toBeVisible({ timeout: ACTION_TIMEOUT });
    await item.click({ timeout: ACTION_TIMEOUT });
    await page.keyboard.press('Escape');
    await expect(group).toContainText(option, { timeout: ACTION_TIMEOUT });
}

/** 收集表单校验错误（红字提示），用于失败诊断 */
async function collectFormErrors(entity: BugCreatePageEntity): Promise<string[]> {
    const errors = await entity.qaFrame
        .locator('.text-danger, .form-tip.text-danger')
        .allInnerTexts()
        .catch(() => [] as string[]);
    return errors.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** 上传附件：直接 setInputFiles（隐藏 input，无需点击上传区——点击会弹出系统文件选择框残留），
 *  再等每个文件名出现在附件列表（大文件上传可能较慢） */
async function uploadAttachments(entity: BugCreatePageEntity, files: string[]) {
    if (files.length === 0) {
        return;
    }
    await entity.fileInput.setInputFiles(files);
    for (const file of files) {
        const name = file.split('/').pop() || file;
        await expect(entity.qaFrame.getByText(name).first()).toBeVisible({ timeout: 60_000 });
        console.log(`[createBug] 附件已上传：${name}`);
    }
}

/**
 * 创建一条 Bug：开表单 → 填模块/版本/标题/步骤/指派人 → 保存 → 断言表单卸载。
 * 返回禅道顶层页面 URL。
 */
export async function createBug(page: Page, params: BugCreateParams): Promise<string> {
    await ensureZentaoLoggedIn(page);
    const entity = new BugCreatePageEntity(page);
    const resolved = resolveBugParams(params);

    await openBugCreateForm(page, entity);
    await selectPickerOption(page, entity, '所属模块', resolved.module);
    await selectPickerOption(page, entity, '影响版本', resolved.build);
    await entity.titleInput.click({ timeout: ACTION_TIMEOUT });
    await entity.titleInput.fill(resolved.title, { timeout: ACTION_TIMEOUT });
    await fillSteps(entity, resolved.steps);
    await selectAssignee(entity, resolved.assignee);
    await uploadAttachments(entity, resolved.attachments);

    // 关掉可能残留的下拉浮层（会遮挡保存按钮），再点保存
    await page.keyboard.press('Escape');
    await entity.titleInput.click({ timeout: ACTION_TIMEOUT });
    await entity.saveButton.click({ timeout: ACTION_TIMEOUT });

    // 成功判定：表单卸载、保存按钮消失（zin 框架内跳转不改顶层 URL，
    // 且 app-qa iframe 恒为 about:blank，只能看内容变化）
    const saved = await expect(entity.saveButton)
        .toBeHidden({ timeout: FORM_TIMEOUT })
        .then(() => true)
        .catch(() => false);
    if (!saved) {
        const errors = await collectFormErrors(entity);
        throw new Error(`提单保存未成功，仍在表单页。校验提示：${errors.join('；') || '（无）'}`);
    }

    console.log(`[createBug] 已创建：${resolved.title}`);
    return page.url();
}

/**
 * 打开指定 ID 的 Bug 详情页并断言加载完成。
 * expectTitle 传入时额外断言标题文本出现在详情页。
 */
export async function openBugById(page: Page, bugId: number, options?: { expectTitle?: string }) {
    await ensureZentaoLoggedIn(page);
    const entity = new BugViewPageEntity(page);
    if (!page.url().includes(`bug-view-${bugId}`)) {
        await page.goto(bugViewUrl(bugId), { waitUntil: 'domcontentloaded' });
    }
    await expect(entity.idBadge(bugId)).toBeVisible({ timeout: FORM_TIMEOUT });
    if (options?.expectTitle) {
        await expect(entity.titleHeading(options.expectTitle)).toBeVisible({ timeout: FORM_TIMEOUT });
    }
    console.log(`[openBugById] 已打开 bug #${bugId}${options?.expectTitle ? `（${options.expectTitle}）` : ''}`);
}

/**
 * 按标题打开 Bug 详情页：产品 bug 列表（默认按 ID 倒序，最新在最前）里点同名链接。
 * 用于 createBug 之后定位刚创建的单（不依赖 ID）。
 */
export async function openBugByTitle(page: Page, title: string) {
    await ensureZentaoLoggedIn(page);
    const entity = new BugViewPageEntity(page);
    if (!page.url().includes('bug-browse-')) {
        await page.goto(`${ZENTAO_BASE_URL}/bug-browse-${zentaoConfig.product.id}.html`, {
            waitUntil: 'domcontentloaded',
        });
    }
    const link = entity.qaFrame.getByRole('link', { name: title, exact: true }).first();
    await expect(link).toBeVisible({ timeout: FORM_TIMEOUT });
    await link.click({ timeout: ACTION_TIMEOUT });
    await expect(entity.titleHeading(title)).toBeVisible({ timeout: FORM_TIMEOUT });
    console.log(`[openBugByTitle] 已打开 bug（${title}）`);
}
