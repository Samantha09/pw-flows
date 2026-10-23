/**
 * 策略模板详情-基础防护页实体（只放定位器，无动作）。动作见同目录 basic-protection.ops.ts。
 */
import type { Locator, Page } from '@playwright/test';
import type { BasicProtectionRiskName } from '../../data/basic-protection.mock';

export const BASIC_PROTECTION_TAB = '基础防护';

export class BasicProtectionPageEntity {
    readonly detailTitle: Locator;
    readonly activeTab: Locator;
    readonly activePane: Locator;
    readonly tableBox: Locator;
    readonly dataTable: Locator;
    readonly tableHead: Locator;
    readonly tableBody: Locator;

    constructor(private readonly page: Page) {
        this.detailTitle = page
            .locator('.t-commom-titlebar-box, .t-tx-title-bar')
            .filter({ hasText: '策略模板详情' })
            .first();
        this.activeTab = page.locator('.ant-tabs-tab-active').filter({ hasText: BASIC_PROTECTION_TAB });
        this.activePane = page.locator('.ant-tabs-tabpane-active').first();
        this.tableBox = this.activePane.locator('.table-box').first();
        this.dataTable = this.tableBox.locator('.ant-table').first();
        this.tableHead = this.dataTable.locator('.ant-table-thead');
        this.tableBody = this.dataTable.locator('.ant-table-tbody');
    }

    tabByText(): Locator {
        return this.page.locator('.ant-tabs-tab').filter({ hasText: BASIC_PROTECTION_TAB }).first();
    }

    totalSwitch(): Locator {
        return this.activePane.locator('.ant-switch').first();
    }

    rowByRiskName(riskName: BasicProtectionRiskName): Locator {
        return this.tableBody
            .locator('tr.ant-table-row')
            .filter({ has: this.page.getByText(riskName, { exact: true }) })
            .first();
    }

    riskRowSwitch(row: Locator, switchIndex: 0 | 1): Locator {
        return row.locator('.ant-switch').nth(switchIndex);
    }

    riskActionSelect(row: Locator): Locator {
        return row.locator('.ant-select').first();
    }

    visibleActionDropdown(): Locator {
        return this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden):visible').last();
    }

    successMessage(): Locator {
        return this.page
            .locator('.ant-message-notice-content')
            .filter({ hasText: /成功|success/i })
            .last();
    }
}
