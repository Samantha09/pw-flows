/**
 * LLM 应用页实体（只放定位器，无动作）。动作见同目录 app.ops.ts。
 * 业务设置 - LLM应用页面（src/pages/businessSetting/LLMApplication）。
 */
import type { Locator, Page } from '@playwright/test';

/** 列表页路由片段（不含 appId 时为列表，含 appId 时为详情） */
export const LLM_APPLICATION_LIST_ROUTE = 'businessSetting/applicationConfiguration';
export const LLM_APPLICATION_LIST_URL = `/apiAudit/index.html#/${LLM_APPLICATION_LIST_ROUTE}`;

export class LLMApplicationPageEntity {
    constructor(private readonly page: Page) {}

    get pageRoot(): Locator {
        return this.page.locator('.page-LLM-application');
    }

    get tabApp(): Locator {
        return this.page.getByRole('tab', { name: '大模型应用' });
    }

    get viewToggle(): Locator {
        return this.page.locator('.page-LLM-application .ant-radio-group');
    }

    get listViewToggle(): Locator {
        return this.viewToggle.locator('.ant-radio-button-wrapper').first();
    }

    get cardViewToggle(): Locator {
        return this.viewToggle.locator('.ant-radio-button-wrapper').nth(1);
    }

    get addAppCard(): Locator {
        return this.page.locator('.add-card-col').filter({ hasText: '添加大模型应用' });
    }

    get addAppModal(): Locator {
        return this.page.locator('.add-llm-application-modal');
    }

    /** 大模型应用列表/表格容器 */
    get appDataTable(): Locator {
        return this.page.locator('.ant-tabs-tabpane.ant-tabs-tabpane-active .ant-table').first();
    }

    get paginationPrev(): Locator {
        return this.page.locator('.page-LLM-application .ant-pagination-prev').last();
    }

    get paginationNext(): Locator {
        return this.page.locator('.page-LLM-application .ant-pagination-next').last();
    }

    /** 当前激活的 Tab 面板 */
    activeListPane(): Locator {
        return this.page.locator('.ant-tabs-tabpane.ant-tabs-tabpane-active').first();
    }

    /** 弹窗内当前激活的 Tab 面板 */
    activeFormPane(modal: Locator): Locator {
        return modal.locator('.ant-tabs-tabpane-active');
    }

    fieldInActivePane(modal: Locator, fieldId: string): Locator {
        return this.activeFormPane(modal).locator(`#${fieldId}`);
    }

    /** 代理/源站地址整块（multi-component-item），内含协议、IP、端口 */
    addressGroupByProtocolId(modal: Locator, protocolFieldId: string): Locator {
        return this.activeFormPane(modal)
            .locator('.multi-component-item')
            .filter({ has: this.page.locator(`#${protocolFieldId}`) });
    }

    portInputInAddressGroup(modal: Locator, protocolFieldId: string): Locator {
        return this.addressGroupByProtocolId(modal, protocolFieldId).locator('.ant-input-number-input');
    }

    /** 卡片视图中按应用名定位卡片 */
    appCardByName(appName: string): Locator {
        return this.page
            .locator('.card-col')
            .filter({ has: this.page.getByText(appName, { exact: true }) })
            .first();
    }

    /** 列表视图中按应用名定位行 */
    appRowByName(appName: string): Locator {
        return this.appDataTable.locator('tr.ant-table-row').filter({ hasText: appName }).first();
    }

    /** 可见的下拉框（最后打开的那个） */
    visibleDropdown(): Locator {
        return this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
    }

    /** 应用绑定冲突确认框 */
    bindingConflictConfirmModal(): Locator {
        return this.page.locator('.ant-modal-confirm').filter({ hasText: '应用绑定冲突' }).last();
    }

    /** 删除确认框 */
    deleteConfirmModal(): Locator {
        return this.page.locator('.ant-modal-confirm');
    }

    /** 行/卡片操作菜单（最后一个可见下拉菜单） */
    visibleActionMenu(): Locator {
        return this.page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu').last();
    }

    /** 当前可见弹窗的关闭按钮 */
    visibleModalCloseButton(): Locator {
        return this.page.locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal-close').last();
    }

    /** 卡片上的代理地址链接 */
    proxyLinkInCard(card: Locator): Locator {
        return card.locator('p').filter({ hasText: '代理地址' }).locator('a[href]').first();
    }
}
