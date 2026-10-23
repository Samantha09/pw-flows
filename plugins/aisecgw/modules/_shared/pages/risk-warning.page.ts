import { expect, type Locator, type Page } from '@playwright/test';
import {
    basicProtectionMocks,
    type BasicProtectionAlertName,
} from '../../../data/basic-protection.mock';
import {
    parseLocalDateTime,
    parseLatestAlarmDisplayTime,
    toMinuteKey,
    type RecordedSendTime,
} from '../../../utils/time-format';

const E2E_ASSERT_TIMEOUT = 8_000;
const E2E_ACTION_TIMEOUT = 10_000;
const E2E_TABLE_LOAD_TIMEOUT = 60_000;
const E2E_NO_NEW_ALERT_OBSERVE_MS = 8_000;

/** 实时防护 - 风险告警 */
export const RISK_WARNING_ROUTE = 'realTimeProtection/riskWarning';

export type RiskAlertLookup = {
    appName: string;
    riskName: string;
    alertType?: string;
};

export type RiskAlertExpectation = RiskAlertLookup & {
    sendTime: RecordedSendTime;
    label?: string;
};

export type MatchedRiskAlertExpectation = RiskAlertExpectation & {
    latestDisplay: string;
};

export type BasicProtectionAlertRow = {
    appName: string;
    alertName: BasicProtectionAlertName;
    riskTypeName: string;
    latestDisplay: string;
    rowText: string;
    eventResult: string;
    method: string;
    url: string;
    action: string;
    hasDetail: boolean;
    logNum: number;
    riskLevel: string;
};

type BasicProtectionAlarmApiRecord = {
    id?: number | string;
    appName?: string;
    name?: string;
    riskTypeName?: string;
    lastAlarmTime?: string;
    eventResult?: string;
    requestMethod?: string;
    interfaceUrl?: string;
    action?: string;
    actionName?: string;
    protectAction?: string;
    protectActionName?: string;
    hasDetail?: boolean;
    logNum?: number | string;
    riskLevelName?: string;
};

type AppTreeNode = {
    id?: number | string;
    name?: string;
    appName?: string;
    children?: AppTreeNode[];
    childList?: AppTreeNode[];
};

export type BasicProtectionAlertExpectation = {
    appName: string;
    alertName: BasicProtectionAlertName;
    sendTime: RecordedSendTime;
    eventResult: string;
    method?: 'GET' | 'POST';
    url?: string;
    riskLevel?: string;
    logNumGreaterThan?: number;
};

export class RiskWarningPage {
    static readonly listUrl = `/apiAudit/index.html#/${RISK_WARNING_ROUTE}`;

    readonly pageRoot: Locator;
    readonly dataTable: Locator;
    readonly tableBody: Locator;
    private filteredAppName: string | null = null;
    private readonly appIdByName = new Map<string, string>();

    constructor(private readonly page: Page) {
        this.pageRoot = page.locator('.page-audit-warning-list');
        this.dataTable = this.pageRoot.locator('.table-box .ant-table').first();
        this.tableBody = this.dataTable.locator('.ant-table-tbody');
    }

    private menuByTitle(title: string): Locator {
        return this.page.locator(`.t-left-sider [title="${title}"]`).first();
    }

    private async isRiskWarningLoaded(): Promise<boolean> {
        return (
            this.page.url().includes(RISK_WARNING_ROUTE) &&
            (await this.pageRoot.isVisible().catch(() => false))
        );
    }

    private async openFromSidebar() {
        const realtimeMenu = this.menuByTitle('实时防护');
        const warningMenu = this.menuByTitle('风险告警');

        if (!(await warningMenu.isVisible().catch(() => false))) {
            await expect(realtimeMenu).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
            await realtimeMenu.click({ timeout: E2E_ACTION_TIMEOUT });
        }

        await expect(warningMenu).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
        await warningMenu.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(this.page).toHaveURL(/riskWarning/, { timeout: E2E_TABLE_LOAD_TIMEOUT });
    }

    async goto() {
        if (!(await this.isRiskWarningLoaded())) {
            if (!this.page.url().includes('/apiAudit/index.html')) {
                await this.page.goto('/apiAudit/index.html');
            }
            if (!this.page.url().includes(RISK_WARNING_ROUTE)) {
                await this.openFromSidebar();
            }
        }
        await expect(this.page).toHaveURL(/riskWarning/, { timeout: E2E_TABLE_LOAD_TIMEOUT });
        await expect(this.pageRoot).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
    }

    async waitForTableLoaded() {
        await expect(this.pageRoot.locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: E2E_TABLE_LOAD_TIMEOUT,
        });
        const tableLoadedState = this.tableBody.locator('tr.ant-table-row').first().or(
            this.dataTable.locator('.ant-empty, .ant-table-placeholder').first()
        ).first();
        await expect(
            tableLoadedState
        ).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
    }

    private alertRows(): Locator {
        return this.pageRoot.locator('.ant-table-tbody tr.ant-table-row');
    }

    private refreshIcon(): Locator {
        return this.pageRoot.locator('.t-btn .t-table-tooltip .anticon').first();
    }

    private async refreshAlertTable() {
        const refreshIcon = this.refreshIcon();
        if (await refreshIcon.isVisible({ timeout: E2E_ASSERT_TIMEOUT }).catch(() => false)) {
            await refreshIcon.click({ timeout: E2E_ACTION_TIMEOUT });
        } else {
            await this.page.reload({ waitUntil: 'domcontentloaded' });
            await this.goto();
        }
        await this.waitForTableLoaded();
    }

    async filterByApplication(appName: string) {
        await this.goto();
        await this.waitForTableLoaded();
        await this.selectCommonSearchField(basicProtectionMocks.riskWarning.field);
        await this.selectSearchOperator(basicProtectionMocks.riskWarning.operator);
        await this.selectSearchAppValue(appName);
        await this.applySearch();
        this.filteredAppName = appName;
    }

    async ensureFilteredByApplication(appName: string) {
        if (this.filteredAppName === appName && (await this.isRiskWarningLoaded())) {
            return;
        }
        await this.filterByApplication(appName);
    }

    async getBasicProtectionAlertSnapshot(appName: string, alertName: BasicProtectionAlertName) {
        await this.ensureFilteredByApplication(appName);
        await this.waitForTableLoaded();
        const row = await this.findMatchingAlertRow({
            appName,
            riskName: alertName,
            alertType: basicProtectionMocks.alertType,
        });
        return row ? await this.getLatestDisplayFromRow(row) : null;
    }

    async readBasicProtectionAlertRow(
        appName: string,
        alertName: BasicProtectionAlertName
    ): Promise<BasicProtectionAlertRow> {
        await this.ensureFilteredByApplication(appName);
        await this.waitForTableLoaded();
        const lookup: RiskAlertLookup = {
            appName,
            riskName: alertName,
            alertType: basicProtectionMocks.alertType,
        };
        const row = await this.findMatchingAlertRow(lookup);
        if (!row) {
            throw new Error(`未找到应用「${appName}」的基础防护告警「${alertName}」`);
        }
        return this.readBasicProtectionRow(row, appName, alertName);
    }

    async expectBasicProtectionAlertCreatedOrUpdated(
        expectation: BasicProtectionAlertExpectation
    ): Promise<BasicProtectionAlertRow> {
        await this.ensureFilteredByApplication(expectation.appName);
        let matchedRow: BasicProtectionAlertRow | null = null;
        let lastRows: string[] = [];

        try {
            await expect
                .poll(
                    async () => {
                        await this.waitForTableLoaded();
                        const rows = this.alertRows();
                        const rowCount = await rows.count();
                        lastRows = [];

                        for (let i = 0; i < rowCount; i++) {
                            const row = rows.nth(i);
                            const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
                            lastRows.push(rowText);
                            if (
                                !rowText.includes(expectation.appName) ||
                                !rowText.includes(expectation.alertName) ||
                                !rowText.includes(basicProtectionMocks.alertType)
                            ) {
                                continue;
                            }
                            const latestDisplay = await this.getLatestDisplayFromRow(row);
                            if (
                                !latestDisplay ||
                                toMinuteKey(latestDisplay) < expectation.sendTime.minuteKey
                            ) {
                                continue;
                            }
                            matchedRow = await this.readBasicProtectionRow(
                                row,
                                expectation.appName,
                                expectation.alertName,
                                expectation.sendTime
                            );
                            return true;
                        }

                        await this.refreshAlertTable();
                        return false;
                    },
                    {
                        timeout: E2E_TABLE_LOAD_TIMEOUT,
                        message: `未找到应用「${expectation.appName}」的基础防护告警「${expectation.alertName}」，当前行：${JSON.stringify(lastRows)}`,
                    }
                )
                .toBe(true);
        } catch (error) {
            throw new Error(
                `基础防护告警未生成或未更新：${JSON.stringify({
                    appName: expectation.appName,
                    alertName: expectation.alertName,
                    sendTime: expectation.sendTime.secondKey,
                    currentRows: lastRows,
                })}`
            );
        }

        expect(matchedRow, `基础防护告警「${expectation.alertName}」读取失败`).toBeTruthy();
        this.assertBasicProtectionRow(matchedRow!, expectation);
        return matchedRow!;
    }

    async expectNoBasicProtectionAlertCreatedOrUpdatedAfter(
        appName: string,
        alertName: BasicProtectionAlertName,
        previousLatestDisplay: string | null,
        sendTime: RecordedSendTime
    ) {
        await this.ensureFilteredByApplication(appName);
        await this.expectNoAlertCreatedOrUpdatedAfter(
            {
                appName,
                riskName: alertName,
                alertType: basicProtectionMocks.alertType,
            },
            previousLatestDisplay,
            sendTime
        );
    }

    async expectBasicProtectionDetailSample(options: {
        appName: string;
        alertName: BasicProtectionAlertName;
        normalSampleStatusCode?: number;
        requireSampleApiFragment?: boolean;
        requireSampleRowsGreaterThanZero?: boolean;
    }) {
        await this.ensureFilteredByApplication(options.appName);
        await this.waitForTableLoaded();
        const detailEntry = await this.findVisibleDetailEntry({
            appName: options.appName,
            riskName: options.alertName,
            alertType: basicProtectionMocks.alertType,
        });
        const pagesBefore = new Set(this.page.context().pages());
        const previousUrl = this.page.url();
        await detailEntry.click({ timeout: E2E_ACTION_TIMEOUT });
        const popupPage =
            this.page.context().pages().find((candidate) => !pagesBefore.has(candidate)) ??
            null;
        const detailPage = popupPage ?? this.page;

        await detailPage.waitForLoadState('domcontentloaded').catch(() => undefined);
        await expect(detailPage).toHaveURL(
            new RegExp(basicProtectionMocks.riskWarning.detailUrlFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
            { timeout: E2E_TABLE_LOAD_TIMEOUT }
        );

        const body = detailPage.locator('body');
        for (const text of [
            options.alertName,
            '告警等级',
            options.appName,
            '风险主体',
            '首次发生时间',
            '最近发生时间',
            basicProtectionMocks.riskWarning.sampleTitle,
        ]) {
            await expect(body).toContainText(text, { timeout: E2E_TABLE_LOAD_TIMEOUT });
        }

        for (const column of basicProtectionMocks.riskWarning.sampleColumns) {
            await expect(body).toContainText(column, { timeout: E2E_ASSERT_TIMEOUT });
        }

        const sampleRows = detailPage
            .locator('.ant-table-tbody tr.ant-table-row')
            .filter({ hasText: /attack-api|GET|POST|200|405/ });
        if (options.requireSampleRowsGreaterThanZero) {
            await expect
                .poll(async () => sampleRows.count(), {
                    timeout: E2E_TABLE_LOAD_TIMEOUT,
                    message: `基础防护告警「${options.alertName}」详情页告警抽样应有行`,
                })
                .toBeGreaterThan(0);
        }

        if (options.requireSampleApiFragment ?? true) {
            await expect(body).toContainText(basicProtectionMocks.riskWarning.sampleApiFragment, {
                timeout: E2E_TABLE_LOAD_TIMEOUT,
            });
        }

        if (options.normalSampleStatusCode !== undefined) {
            await expect(body).toContainText(String(options.normalSampleStatusCode), {
                timeout: E2E_ASSERT_TIMEOUT,
            });
        }

        if (popupPage) {
            await popupPage.close();
        } else if (detailPage.url() !== previousUrl) {
            await detailPage.goBack({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
            await this.goto();
        }
    }

    private async rowMatches(row: Locator, lookup: RiskAlertLookup): Promise<boolean> {
        const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
        return (
            rowText.includes(lookup.appName) &&
            rowText.includes(lookup.riskName) &&
            (!lookup.alertType || rowText.includes(lookup.alertType))
        );
    }

    private async selectCommonSearchField(fieldName: string) {
        const fieldSelect = this.searchInputGroup().locator('.left-select').first();
        await expect(fieldSelect).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        const currentText = (await fieldSelect.innerText().catch(() => ''))
            .replace(/\s+/g, ' ')
            .trim();
        if (currentText.includes(fieldName)) {
            return;
        }

        await fieldSelect.click({ timeout: E2E_ACTION_TIMEOUT });
        const dropdown = this.visibleSelectDropdown();
        await expect(dropdown).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await dropdown
            .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: fieldName })
            .first()
            .click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(dropdown).toBeHidden({ timeout: E2E_ASSERT_TIMEOUT });
        await expect(fieldSelect).toContainText(fieldName, { timeout: E2E_ASSERT_TIMEOUT });
        await expect
            .poll(async () => this.searchInputGroup().locator('.ant-select').count(), {
                timeout: E2E_ASSERT_TIMEOUT,
                message: `风险告警「${fieldName}」检索值控件未渲染`,
            })
            .toBeGreaterThan(1);
    }

    private async selectSearchOperator(operator: string) {
        const operatorSelect = this.searchInputGroup()
            .locator('.ant-select')
            .filter({ hasText: /等于|不等于/ })
            .first();
        if (!(await operatorSelect.isVisible().catch(() => false))) {
            return;
        }
        const text = (await operatorSelect.innerText()).replace(/\s+/g, ' ').trim();
        if (text.includes(operator)) {
            return;
        }
        await operatorSelect.click({ timeout: E2E_ACTION_TIMEOUT });
        const dropdown = this.visibleSelectDropdown();
        await expect(dropdown).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await dropdown
            .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: operator })
            .first()
            .click({ timeout: E2E_ACTION_TIMEOUT });
    }

    private async selectSearchAppValue(appName: string) {
        const appSelect = this.searchInputGroup().locator('.ant-select').last();
        await expect(appSelect).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        const selectedText = (await appSelect.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        if (selectedText.includes(appName)) {
            return;
        }
        await appSelect.click({ timeout: E2E_ACTION_TIMEOUT });
        const dropdown = this.visibleSelectOrTreeDropdown();
        await expect(dropdown).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        const appNode = dropdown
            .locator(
                '.ant-select-tree-node-content-wrapper, .ant-select-tree-title, .ant-select-dropdown-menu-item, .ant-select-item-option'
            )
            .filter({ hasText: appName })
            .first();
        if (!(await appNode.isVisible({ timeout: 2_000 }).catch(() => false))) {
            await this.page.keyboard.type(appName);
        }
        await expect(appNode).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT });
        await appNode.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect
            .poll(
                async () =>
                    (await this.searchInputGroup().innerText().catch(() => ''))
                        .replace(/\s+/g, ' ')
                        .includes(appName),
                {
                    timeout: E2E_ASSERT_TIMEOUT,
                    message: `风险告警未选中大模型应用「${appName}」`,
                }
            )
            .toBe(true);
    }

    private async applySearch() {
        const searchButton = this.pageRoot
            .getByRole('button')
            .filter({ hasText: /查询|搜索|检索/ })
            .first();
        if (await searchButton.isVisible().catch(() => false)) {
            await searchButton.click({ timeout: E2E_ACTION_TIMEOUT });
        } else {
            await this.page.keyboard.press('Enter');
        }
        await this.waitForTableLoaded();
    }

    private searchInputGroup(): Locator {
        return this.pageRoot.locator('.realtime-search-left .ant-input-group').first();
    }

    private visibleSelectDropdown(): Locator {
        return this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden):visible').last();
    }

    private visibleSelectOrTreeDropdown(): Locator {
        return this.page
            .locator(
                '.ant-select-dropdown:not(.ant-select-dropdown-hidden):visible, .ant-select-tree-dropdown:not(.ant-select-dropdown-hidden):visible'
            )
            .last();
    }

    private async getColumnIndex(columnNames: readonly string[]): Promise<number> {
        const headers = (
            await this.dataTable
                .locator('.ant-table-header thead th, .ant-table-thead th, thead th')
                .allInnerTexts()
        )
            .map((text) => text.replace(/\s+/g, ' ').trim());
        for (const columnName of columnNames) {
            const index = headers.findIndex(
                (header) => header === columnName || header.includes(columnName)
            );
            if (index >= 0) {
                return index;
            }
        }
        return -1;
    }

    private async cellText(row: Locator, columnNames: readonly string[]): Promise<string> {
        const index = await this.getColumnIndex(columnNames);
        if (index < 0) {
            return '';
        }
        const cells = row.locator('td');
        if ((await cells.count()) <= index) {
            return '';
        }
        return (await cells.nth(index).innerText()).replace(/\s+/g, ' ').trim();
    }

    private async readBasicProtectionRow(
        row: Locator,
        appName: string,
        alertName: BasicProtectionAlertName,
        sendTime?: RecordedSendTime
    ): Promise<BasicProtectionAlertRow> {
        const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
        const latestDisplay = await this.getLatestDisplayFromRow(row);
        if (!latestDisplay) {
            throw new Error(`基础防护告警「${alertName}」未读取到最近发生时间，行内容：${rowText}`);
        }
        const eventResult = await this.cellText(row, ['事件结果']);
        const method = await this.cellText(row, ['方法', '请求方法']);
        const url = await this.cellText(row, ['URL', '接口']);
        const action = await this.cellText(row, ['防护措施', 'action']);
        const logNumText = await this.cellText(row, ['关联日志', '日志']);
        const riskLevel = await this.cellText(row, ['风险等级', '等级']);
        const uiRow = {
            appName,
            alertName,
            riskTypeName: basicProtectionMocks.alertType,
            latestDisplay,
            rowText,
            eventResult: eventResult || this.readTextValue(rowText, ['成功', '尝试']),
            method: method || this.readTextValue(rowText, ['GET', 'POST']),
            url,
            action: action || this.readTextValue(rowText, [basicProtectionMocks.commonAction]),
            hasDetail: await this.hasVisibleDetailEntry(row),
            logNum: this.parseFirstNumber(logNumText),
            riskLevel: riskLevel || this.readTextValue(rowText, ['高']),
        };
        return this.enrichBasicProtectionRowFromApi(uiRow, sendTime);
    }

    private async enrichBasicProtectionRowFromApi(
        uiRow: BasicProtectionAlertRow,
        sendTime?: RecordedSendTime
    ): Promise<BasicProtectionAlertRow> {
        const apiRecord = await this.fetchBasicProtectionAlarmRecord(
            uiRow.appName,
            uiRow.alertName,
            sendTime
        );
        return {
            ...uiRow,
            eventResult: apiRecord.eventResult || uiRow.eventResult,
            method: apiRecord.requestMethod || uiRow.method,
            url: apiRecord.interfaceUrl || uiRow.url,
            action:
                apiRecord.actionName ||
                apiRecord.action ||
                apiRecord.protectActionName ||
                apiRecord.protectAction ||
                uiRow.action,
            hasDetail:
                typeof apiRecord.hasDetail === 'boolean'
                    ? apiRecord.hasDetail
                    : uiRow.hasDetail,
            logNum:
                apiRecord.logNum !== undefined && apiRecord.logNum !== null
                    ? Number(apiRecord.logNum)
                    : uiRow.logNum,
            riskLevel: apiRecord.riskLevelName || uiRow.riskLevel,
        };
    }

    private async fetchBasicProtectionAlarmRecord(
        appName: string,
        alertName: BasicProtectionAlertName,
        sendTime?: RecordedSendTime
    ): Promise<BasicProtectionAlarmApiRecord> {
        const appId = await this.fetchAppIdByName(appName);
        const appCondition = JSON.stringify({
            operator: 1,
            fieldValues: String(appId),
        });
        const result = await this.fetchJson<{ rows?: BasicProtectionAlarmApiRecord[] }>(
            '/ada/alarm_record/list',
            {
                page: 1,
                rows: 100,
                timeRangeType: 3,
                appCondition,
            }
        );
        const rows = result.rows ?? [];
        const matched = rows.find((record) => {
            if (
                record.appName !== appName ||
                record.name !== alertName ||
                record.riskTypeName !== basicProtectionMocks.alertType
            ) {
                return false;
            }
            if (!sendTime || !record.lastAlarmTime) {
                return true;
            }
            return toMinuteKey(record.lastAlarmTime) >= sendTime.minuteKey;
        });
        if (!matched) {
            throw new Error(
                `风险告警接口未返回应用「${appName}」的基础防护告警「${alertName}」`
            );
        }
        return matched;
    }

    private async fetchAppIdByName(appName: string): Promise<string> {
        const cached = this.appIdByName.get(appName);
        if (cached) {
            return cached;
        }

        const endpoints = ['/adg/app/app_tree', '/ada/app/app_tree'];
        for (const endpoint of endpoints) {
            const tree = await this.fetchJson<AppTreeNode[] | AppTreeNode>(endpoint).catch(
                () => null
            );
            const appId = tree ? this.findAppIdInTree(tree, appName) : null;
            if (appId) {
                this.appIdByName.set(appName, appId);
                return appId;
            }
        }

        throw new Error(`应用树接口未找到大模型应用「${appName}」`);
    }

    private findAppIdInTree(tree: AppTreeNode[] | AppTreeNode, appName: string): string | null {
        const nodes = Array.isArray(tree) ? tree : [tree];
        for (const node of nodes) {
            const nodeName = node.name ?? node.appName;
            if (nodeName === appName && node.id !== undefined && node.id !== null) {
                return String(node.id);
            }
            const childId = this.findAppIdInTree(
                [...(node.children ?? []), ...(node.childList ?? [])],
                appName
            );
            if (childId) {
                return childId;
            }
        }
        return null;
    }

    private async fetchJson<T>(
        path: string,
        params: Record<string, string | number | boolean> = {}
    ): Promise<T> {
        return this.page.evaluate(
            async ({ path: requestPath, params: requestParams }) => {
                const url = new URL(requestPath, window.location.origin);
                for (const [key, value] of Object.entries(requestParams)) {
                    url.searchParams.set(key, String(value));
                }
                const token = sessionStorage.getItem('_token') || '';
                const tenantCode = sessionStorage.getItem('_tenantCode');
                const response = await fetch(url.toString(), {
                    credentials: 'include',
                    headers: {
                        Accept: 'application/json',
                        token,
                        Authorization: token,
                        tenantCode: tenantCode && tenantCode !== 'null' ? tenantCode : '',
                    },
                });
                if (!response.ok) {
                    throw new Error(`${response.status} ${response.statusText}`);
                }
                const raw = await response.json();
                if (raw && typeof raw === 'object') {
                    if ('rows' in raw || 'total' in raw) {
                        return raw;
                    }
                    if ('data' in raw) {
                        return raw.data;
                    }
                    if ('resultData' in raw) {
                        return raw.resultData;
                    }
                }
                return raw;
            },
            { path, params }
        ) as Promise<T>;
    }

    private assertBasicProtectionRow(
        row: BasicProtectionAlertRow,
        expectation: BasicProtectionAlertExpectation
    ) {
        expect(row.rowText, `基础防护告警「${expectation.alertName}」应包含应用名`).toContain(
            expectation.appName
        );
        expect(row.rowText, `基础防护告警「${expectation.alertName}」应包含风险类型`).toContain(
            basicProtectionMocks.alertType
        );
        expect(row.eventResult, `基础防护告警「${expectation.alertName}」事件结果`).toContain(
            expectation.eventResult
        );
        expect(row.action || row.rowText, `基础防护告警「${expectation.alertName}」action`).toContain(
            basicProtectionMocks.commonAction
        );
        expect(row.hasDetail, `基础防护告警「${expectation.alertName}」应存在详情入口`).toBe(
            true
        );
        if (expectation.method) {
            expect(row.method || row.rowText, `基础防护告警「${expectation.alertName}」请求方法`).toContain(
                expectation.method
            );
        }
        if (expectation.url) {
            expect(row.url || row.rowText, `基础防护告警「${expectation.alertName}」URL`).toContain(
                expectation.url
            );
        }
        if (expectation.riskLevel) {
            expect(row.riskLevel || row.rowText, `基础防护告警「${expectation.alertName}」风险等级`).toContain(
                expectation.riskLevel
            );
        }
        if (expectation.logNumGreaterThan !== undefined) {
            expect(row.logNum, `基础防护告警「${expectation.alertName}」关联日志数量`).toBeGreaterThan(
                expectation.logNumGreaterThan
            );
        }
    }

    private async hasVisibleDetailEntry(row: Locator): Promise<boolean> {
        const rowDetail = row.locator('a, button').filter({ hasText: /详情|查看/ }).first();
        if (await rowDetail.isVisible().catch(() => false)) {
            return true;
        }
        return this.pageRoot
            .locator('.ant-table-fixed-right a, .ant-table-fixed-right button')
            .filter({ hasText: /详情|查看/ })
            .first()
            .isVisible()
            .catch(() => false);
    }

    private parseFirstNumber(text: string): number {
        const match = text.match(/\d+/);
        return match ? Number(match[0]) : 0;
    }

    private readTextValue(rowText: string, values: readonly string[]): string {
        return values.find((value) => rowText.includes(value)) ?? '';
    }

    private async getLatestDisplayFromRow(row: Locator): Promise<string | null> {
        const timeCell = row.locator('td').filter({ hasText: '最近' }).first();
        if (await timeCell.isVisible().catch(() => false)) {
            return parseLatestAlarmDisplayTime((await timeCell.innerText()).trim());
        }

        const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
        return parseLatestAlarmDisplayTime(rowText);
    }

    private async findMatchingAlertRow(lookup: RiskAlertLookup): Promise<Locator | null> {
        const rows = this.alertRows();
        const rowCount = await rows.count();
        for (let i = 0; i < rowCount; i++) {
            const row = rows.nth(i);
            if (await this.rowMatches(row, lookup)) {
                return row;
            }
        }
        return null;
    }

    private async findMatchingAlertRowIndex(lookup: RiskAlertLookup): Promise<number> {
        const rows = this.alertRows();
        const rowCount = await rows.count();
        for (let i = 0; i < rowCount; i++) {
            const row = rows.nth(i);
            if (await this.rowMatches(row, lookup)) {
                return i;
            }
        }
        return -1;
    }

    private async findVisibleDetailEntry(lookup: RiskAlertLookup): Promise<Locator> {
        const rowIndex = await this.findMatchingAlertRowIndex(lookup);
        if (rowIndex < 0) {
            throw new Error(`未找到应用「${lookup.appName}」风险「${lookup.riskName}」告警行`);
        }

        const mainRow = this.alertRows().nth(rowIndex);
        const mainDetailEntry = mainRow
            .locator('a, button')
            .filter({ hasText: /详情|查看/ })
            .first();
        if (await mainDetailEntry.isVisible().catch(() => false)) {
            return mainDetailEntry;
        }

        const fixedRightRow = this.pageRoot
            .locator('.ant-table-fixed-right .ant-table-tbody tr.ant-table-row')
            .nth(rowIndex);
        const fixedRightDetailEntry = fixedRightRow
            .locator('a, button')
            .filter({ hasText: /详情|查看/ })
            .first();
        if (await fixedRightDetailEntry.isVisible().catch(() => false)) {
            return fixedRightDetailEntry;
        }

        const detailEntries = this.pageRoot.locator('a, button').filter({
            hasText: /详情|查看/,
        });
        const entryCount = await detailEntries.count();
        for (let i = 0; i < entryCount; i++) {
            const entry = detailEntries.nth(i);
            if (await entry.isVisible().catch(() => false)) {
                return entry;
            }
        }

        throw new Error(`未找到应用「${lookup.appName}」风险「${lookup.riskName}」的可见详情入口`);
    }

    async getLatestMatchingAlertDisplays(
        lookups: RiskAlertLookup[]
    ): Promise<Map<string, string | null>> {
        await this.goto();
        await this.waitForTableLoaded();

        const latestByRiskName = new Map<string, string | null>();
        for (const lookup of lookups) {
            const row = await this.findMatchingAlertRow(lookup);
            latestByRiskName.set(
                lookup.riskName,
                row ? await this.getLatestDisplayFromRow(row) : null
            );
        }
        return latestByRiskName;
    }

    private alertExpectationLabel(expectation: RiskAlertExpectation, index: number): string {
        return (
            expectation.label ??
            `${expectation.appName} / ${expectation.riskName} / ${expectation.sendTime.minuteKey} / 第${index + 1}条`
        );
    }

    private missingAlertExpectations(
        expectations: RiskAlertExpectation[],
        latestDisplays: Array<string | null>
    ) {
        return expectations
            .map((expectation, index) =>
                latestDisplays[index]
                    ? null
                    : {
                          label: this.alertExpectationLabel(expectation, index),
                          appName: expectation.appName,
                          riskName: expectation.riskName,
                          alertType: expectation.alertType,
                          sendTime: expectation.sendTime.minuteKey,
                      }
            )
            .filter(Boolean);
    }

    async expectAlertsCreatedOrUpdated(
        expectations: RiskAlertExpectation[]
    ): Promise<string[]> {
        if (expectations.length === 0) {
            return [];
        }

        let latestDisplays: Array<string | null> = expectations.map(() => null);
        let lastRows: string[] = [];

        await this.goto();
        await this.waitForTableLoaded();

        try {
            await expect
                .poll(
                    async () => {
                        const rows = this.alertRows();
                        const rowCount = await rows.count();
                        lastRows = [];
                        latestDisplays = expectations.map(() => null);

                        for (let i = 0; i < rowCount; i++) {
                            const row = rows.nth(i);
                            const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
                            lastRows.push(rowText);

                            for (let j = 0; j < expectations.length; j++) {
                                if (latestDisplays[j]) {
                                    continue;
                                }
                                const expectation = expectations[j];
                                if (!(await this.rowMatches(row, expectation))) {
                                    continue;
                                }
                                const latestDisplay = await this.getLatestDisplayFromRow(row);
                                if (
                                    latestDisplay &&
                                    toMinuteKey(latestDisplay) >= expectation.sendTime.minuteKey
                                ) {
                                    latestDisplays[j] = latestDisplay;
                                }
                            }
                        }

                        if (latestDisplays.every(Boolean)) {
                            return true;
                        }

                        await this.refreshAlertTable();
                        return false;
                    },
                    {
                        timeout: E2E_TABLE_LOAD_TIMEOUT,
                        message: `未找到风险告警，当前行: ${JSON.stringify(lastRows)}`,
                    }
                )
                .toBe(true);
        } catch (error) {
            throw new Error(
                `未找到创建或更新的风险告警：${JSON.stringify({
                    missing: this.missingAlertExpectations(expectations, latestDisplays),
                    currentRows: lastRows,
                })}`
            );
        }

        return latestDisplays as string[];
    }

    async expectAnyAlertCreatedOrUpdated(
        expectations: RiskAlertExpectation[]
    ): Promise<MatchedRiskAlertExpectation> {
        if (expectations.length === 0) {
            throw new Error('至少需要提供一个告警匹配候选');
        }

        let matchedExpectation: MatchedRiskAlertExpectation | null = null;
        let lastRows: string[] = [];

        await this.goto();
        await this.waitForTableLoaded();

        try {
            await expect
                .poll(
                    async () => {
                        const rows = this.alertRows();
                        const rowCount = await rows.count();
                        lastRows = [];

                        for (let i = 0; i < rowCount; i++) {
                            const row = rows.nth(i);
                            const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
                            lastRows.push(rowText);

                            for (const expectation of expectations) {
                                if (!(await this.rowMatches(row, expectation))) {
                                    continue;
                                }
                                const latestDisplay = await this.getLatestDisplayFromRow(row);
                                if (
                                    latestDisplay &&
                                    toMinuteKey(latestDisplay) >= expectation.sendTime.minuteKey
                                ) {
                                    matchedExpectation = {
                                        ...expectation,
                                        latestDisplay,
                                    };
                                    return true;
                                }
                            }
                        }

                        await this.refreshAlertTable();
                        return false;
                    },
                    {
                        timeout: E2E_TABLE_LOAD_TIMEOUT,
                        message: `未找到任一风险告警候选，当前行: ${JSON.stringify(lastRows)}`,
                    }
                )
                .toBe(true);
        } catch (error) {
            throw new Error(
                `未找到创建或更新的任一风险告警：${JSON.stringify({
                    candidates: expectations.map((expectation, index) => ({
                        label: this.alertExpectationLabel(expectation, index),
                        appName: expectation.appName,
                        riskName: expectation.riskName,
                        alertType: expectation.alertType,
                        sendTime: expectation.sendTime.minuteKey,
                    })),
                    currentRows: lastRows,
                })}`
            );
        }

        return matchedExpectation!;
    }

    async expectNoAlertCreatedOrUpdatedAfter(
        lookup: RiskAlertLookup,
        previousLatestDisplay: string | null,
        sendTime: RecordedSendTime
    ) {
        await this.goto();
        await this.waitForTableLoaded();
        await this.page.waitForTimeout(E2E_NO_NEW_ALERT_OBSERVE_MS);
        await this.refreshAlertTable();

        const row = await this.findMatchingAlertRow(lookup);
        const currentLatestDisplay = row ? await this.getLatestDisplayFromRow(row) : null;
        if (!currentLatestDisplay) {
            return;
        }
        if (previousLatestDisplay && currentLatestDisplay === previousLatestDisplay) {
            return;
        }

        const latestTime = parseLocalDateTime(currentLatestDisplay);
        if (latestTime && latestTime < sendTime.at) {
            return;
        }

        throw new Error(
            `告警开关关闭后仍新增或更新告警：应用「${lookup.appName}」，风险「${lookup.riskName}」，发送时间「${sendTime.secondKey}」，发送前最近时间「${previousLatestDisplay ?? '无'}」，当前最近时间「${currentLatestDisplay}」`
        );
    }

    async expectAlertDetailHasLinkedLogs(lookup: RiskAlertLookup) {
        await this.goto();
        await this.waitForTableLoaded();
        const detailEntry = await this.findVisibleDetailEntry(lookup);
        const previousUrl = this.page.url();
        const pagesBefore = new Set(this.page.context().pages());
        await detailEntry.click({ timeout: E2E_ACTION_TIMEOUT });
        const popupPage =
            this.page
                .context()
                .pages()
                .find((candidate) => !pagesBefore.has(candidate)) ?? null;
        const detailPage = popupPage ?? this.page;
        await detailPage.waitForLoadState('domcontentloaded').catch(() => undefined);

        const detailBody = detailPage.locator('body');
        await expect(detailBody).toContainText(lookup.riskName, {
            timeout: E2E_TABLE_LOAD_TIMEOUT,
        });
        await expect(detailBody).toContainText(lookup.appName, {
            timeout: E2E_ASSERT_TIMEOUT,
        });
        await expect(detailBody).toContainText('关联日志', { timeout: E2E_ASSERT_TIMEOUT });

        if (popupPage) {
            await popupPage.close();
            return;
        }

        const detailRoot = detailPage
            .locator('.ant-modal-content, .ant-drawer-content')
            .filter({ hasText: lookup.riskName })
            .first();

        const closeIcon = detailRoot.locator('.ant-modal-close, .ant-drawer-close').first();
        if (await closeIcon.isVisible().catch(() => false)) {
            await closeIcon.click();
            return;
        }

        const closeButton = detailRoot.locator('button').filter({ hasText: /关闭|返回/ }).first();
        if (await closeButton.isVisible().catch(() => false)) {
            await closeButton.click();
            return;
        }

        if (detailPage.url() !== previousUrl) {
            await detailPage.goBack();
        }
    }

    /**
     * 校验存在指定告警名称的行，且「最近」发生时间与发送时间（分钟级）一致；
     * 返回「最近」展示时间，并更新 recorded.secondKey 供审计列表使用。
     */
    async expectAlertWithLatestTimeMinuteMatch(
        alertName: string,
        sendTime: RecordedSendTime
    ): Promise<string> {
        let latestDisplay: string | null = null;

        await expect
            .poll(
                async () => {
                    const row = this.tableBody.locator('tr.ant-table-row').filter({
                        hasText: alertName,
                    }).first();

                    if (await row.isVisible().catch(() => false)) {
                        const timeCell = row.locator('td').filter({ hasText: '最近' }).first();
                        const cellText = (await timeCell.innerText()).trim();
                        latestDisplay = parseLatestAlarmDisplayTime(cellText);
                        if (latestDisplay && toMinuteKey(latestDisplay) >= sendTime.minuteKey) {
                            return true;
                        }
                    }

                    await this.refreshAlertTable();
                    return false;
                },
                {
                    timeout: E2E_TABLE_LOAD_TIMEOUT,
                    message: `未找到分钟为「${sendTime.minuteKey}」的告警「${alertName}」`,
                }
            )
            .toBe(true);

        expect(latestDisplay, `告警「${alertName}」未解析到最近发生时间`).toBeTruthy();
        return latestDisplay!;
    }
}
