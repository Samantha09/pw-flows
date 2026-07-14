/**
 * 策略模板页实体（只放定位器，无动作）。动作见同目录 template.ops.ts。
 * 防护设置 - 策略模板（src/pages/protectionSetting/strategyTemplate）。
 */
import type { Locator, Page } from '@playwright/test';
import { strategyTemplateMocks } from '../../data/protection-setting-strategy-template.mock';

export const STRATEGY_TEMPLATE_ROUTE = 'protectionSetting/strategyTemplate';
export const STRATEGY_TEMPLATE_LIST_URL = `/apiAudit/index.html#/${STRATEGY_TEMPLATE_ROUTE}`;

export class StrategyTemplatePageEntity {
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
    readonly bindAppSelect: Locator;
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
        this.bindAppSelect = this.modal.locator('div#appIds');
        this.submitButton = this.modal
            .locator('.ant-modal-footer')
            .getByRole('button')
            .filter({ hasText: /确定|确 定/ });
    }

    rowByName(name: string): Locator {
        return this.tableBody.locator('tr').filter({ hasText: name }).first();
    }

    visibleDropdown(): Locator {
        return this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
    }

    deleteConfirmModal(): Locator {
        return this.page.locator('.ant-modal-confirm');
    }

    bindAppTags(): Locator {
        return this.bindAppSelect.locator('.ant-select-selection-item, .ant-select-selection__choice');
    }

    bindAppTag(appName: string): Locator {
        return this.bindAppTags().filter({ hasText: appName }).first();
    }

    menuByTitle(title: string): Locator {
        return this.page.locator(`.t-left-sider [title="${title}"]`).first();
    }

    detailTitle(): Locator {
        return this.page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
    }

    visibleModalWrap(): Locator {
        return this.page.locator('.ant-modal-wrap:not(.ant-modal-hidden)').last();
    }
}
