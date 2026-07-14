/**
 * 禅道提 Bug 表单页实体（只放定位器，无动作）。动作见 bug.ops.ts。
 * 原始录制：zentao/raw/bug-create-flow.ts。
 * 注意：禅道 21 zin 架构下「测试」应用在 iframe[name="app-qa"] 里，全部定位器都要进 frame。
 */
import type { FrameLocator, Locator, Page } from '@playwright/test';
import { ZENTAO_BASE_URL } from '../../_shared/pages/login.page';
import { zentaoConfig } from '../../../zentao.config';
import { STEPS_TEMPLATE } from '../../../data/bug.mock';

/** 提单直达 URL（带产品/项目参数，免去表单里再选） */
export function bugCreateUrl(
    productId = zentaoConfig.product.id,
    projectId = zentaoConfig.project.id
) {
    return `${ZENTAO_BASE_URL}/bug-create-${productId}--productID=${productId},moduleID=0,projectID=${projectId},executionID=,regionID=,allBuilds=,allUsers=-global.html`;
}

export class BugCreatePageEntity {
    constructor(private readonly page: Page) {}

    /** 测试应用 iframe（提单表单在其中渲染） */
    get qaFrame(): FrameLocator {
        return this.page.frameLocator('iframe[name="app-qa"]');
    }

    /** Bug 标题输入框（zin 稳定 id） */
    get titleInput(): Locator {
        return this.qaFrame.locator('#zin_bug_create_colorInput');
    }

    /** 重现步骤富文本编辑器（默认含模板文本 [步骤][结果][期望]） */
    get stepsEditor(): Locator {
        return this.qaFrame.getByText(STEPS_TEMPLATE);
    }

    /** 保存按钮（成功后表单卸载、按钮消失，可据此判定保存结果） */
    get saveButton(): Locator {
        return this.qaFrame.getByRole('button', { name: '保存', exact: true });
    }

    /** 表单分组（如「当前指派」「所属模块」「影响版本」所在行） */
    formGroup(label: string): Locator {
        return this.qaFrame.locator('.form-group', { hasText: label }).first();
    }

    /** zui picker 下拉浮层（.pick-pop.popup，打开后出现） */
    get pickDropdown(): Locator {
        return this.qaFrame.locator('.pick-pop.popup').first();
    }

    /** picker 下拉中的选项（.item-title，按精确文本匹配） */
    pickOption(text: string): Locator {
        return this.qaFrame.locator('.pick-pop.popup .item-title').getByText(text, { exact: true }).first();
    }

    /** 指派候选项（下拉中的「X:姓名」链接） */
    assigneeOption(name: string): Locator {
        return this.qaFrame.getByRole('link', { name });
    }

    /** 附件上传区（点击唤起文件选择） */
    get attachmentArea(): Locator {
        return this.qaFrame.getByText('选择文件可点击添加或拖拽上传, 不超过 100.0MB');
    }

    /** 附件文件输入（setInputFiles 用） */
    get fileInput(): Locator {
        return this.qaFrame.getByLabel('选择文件可点击添加或拖拽上传, 不超过 100.0MB');
    }
}
