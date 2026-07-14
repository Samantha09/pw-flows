/**
 * 禅道 Bug 详情页实体（只放定位器，无动作）。动作见 bug.ops.ts。
 * 与提单页一样，内容渲染在 iframe[name="app-qa"] 里。
 */
import type { FrameLocator, Locator, Page } from '@playwright/test';
import { ZENTAO_BASE_URL } from '../../_shared/pages/login.page';

/** Bug 详情页直达 URL */
export function bugViewUrl(bugId: number) {
    return `${ZENTAO_BASE_URL}/bug-view-${bugId}.html`;
}

export class BugViewPageEntity {
    constructor(private readonly page: Page) {}

    get qaFrame(): FrameLocator {
        return this.page.frameLocator('iframe[name="app-qa"]');
    }

    /** 详情页主标题（Bug 标题文本） */
    titleHeading(title: string): Locator {
        return this.qaFrame.getByText(title, { exact: true }).first();
    }

    /** Bug 编号（纯数字文本，如 YOUR_BUG_ID，个别主题带 # 前缀） */
    idBadge(bugId: number): Locator {
        return this.qaFrame.getByText(new RegExp(`^#?${bugId}$`)).first();
    }

    /** 删除按钮（操作栏，可能在「更多」下拉里） */
    get deleteButton(): Locator {
        return this.qaFrame
            .getByRole('link', { name: '删除', exact: true })
            .or(this.qaFrame.getByRole('button', { name: '删除', exact: true }))
            .first();
    }

    /** 操作栏「更多」按钮（删除可能折叠在其中） */
    get moreButton(): Locator {
        return this.qaFrame
            .getByRole('button', { name: '更多' })
            .or(this.qaFrame.getByText('更多', { exact: true }))
            .first();
    }
}
