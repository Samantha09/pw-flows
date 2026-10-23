import { expect, type Locator, type Page } from '@playwright/test';
import { basicProtectionMocks } from '../../../data/basic-protection.mock';
import { parseLocalDateTime, toMinuteKey, type RecordedSendTime } from '../../../utils/time-format';

const E2E_ASSERT_TIMEOUT = 8_000;
const E2E_ACTION_TIMEOUT = 10_000;
const E2E_TABLE_LOAD_TIMEOUT = 90_000;
const E2E_QA_LOG_POLL_TIMEOUT = 120_000;
const E2E_QA_LOG_POLL_INTERVAL_MS = 2_000;
const E2E_QA_LOG_MATCH_TIME_TOLERANCE_MS = 5_000;

/** 实时防护 - 安全审计 */
export const SECURITY_AUDIT_ROUTE = 'realTimeProtection/securityAudit';

export type QaLogRecord = {
    requestTime: string;
    prompt: string;
    appName: string;
    risk: string;
    riskLevel: string;
    action: string;
    rowText: string;
};

export type QaLogLookup = {
    appName: string;
    sendTime: {
        minuteKey: string;
        secondKey: string;
    };
    prompt?: string;
    expectedRisk?: string;
    expectedRiskLevel?: string;
    expectedAction?: string;
    columns: {
        requestTime: string;
        prompt: string;
        app: string;
        risk: string;
        riskLevel: string;
        action: string;
    };
};

export type QaLogBatchLookup = QaLogLookup & {
    label?: string;
};

type QaLogReadOptions = {
    tabLabel?: string;
};

export class SecurityAuditPage {
    static readonly listUrl = `/apiAudit/index.html#/${SECURITY_AUDIT_ROUTE}`;

    readonly pageRoot: Locator;
    readonly tabs: Locator;
    private filteredAppName: string | null = null;

    constructor(private readonly page: Page) {
        this.pageRoot = page.locator('.page-adg-audit-retrieval-list');
        this.tabs = this.pageRoot.locator('.t-page-tab');
    }

    private root(): Locator {
        return this.page
            .locator('.page-adg-audit-retrieval-list')
            .filter({ hasText: /问答日志|全部问答日志/ })
            .last();
    }

    private async isSecurityAuditLoaded(): Promise<boolean> {
        return (
            this.page.url().includes(SECURITY_AUDIT_ROUTE) &&
            (await this.root()
                .getByText('问答日志', { exact: true })
                .first()
                .isVisible()
                .catch(() => false))
        );
    }

    private menuByTitle(title: string): Locator {
        return this.page.locator(`.t-left-sider [title="${title}"]`).first();
    }

    private async openFromSidebar() {
        const realtimeMenu = this.menuByTitle('实时防护');
        const auditMenu = this.menuByTitle('安全审计');

        if (!(await auditMenu.isVisible().catch(() => false))) {
            await expect(realtimeMenu).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
            await realtimeMenu.click({ timeout: E2E_ACTION_TIMEOUT });
        }

        await expect(auditMenu).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
        await auditMenu.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(this.page).toHaveURL(/securityAudit/, { timeout: E2E_TABLE_LOAD_TIMEOUT });
    }

    /** 当前激活 Tab 下的问答/审计列表容器 */
    private activeTabPane(): Locator {
        return this.root().locator('.ant-tabs-tabpane-active');
    }

    private tableBox(): Locator {
        return this.activeTabPane().locator('.table-box');
    }

    private tableBody(): Locator {
        return this.tableBox().locator('.ant-table-tbody').first();
    }

    /** 当前 Tab 搜索栏右侧 TableTooltip（含刷新、列展示等） */
    private tableTooltip(): Locator {
        return this.activeTabPane().locator('.t-btn .t-table-tooltip');
    }

    async goto() {
        if (!(await this.isSecurityAuditLoaded())) {
            if (!this.page.url().includes('/apiAudit/index.html')) {
                await this.page.goto('/apiAudit/index.html');
            }
            if (!this.page.url().includes(SECURITY_AUDIT_ROUTE)) {
                await this.openFromSidebar();
            }
        }

        await expect(this.page).toHaveURL(/securityAudit/, { timeout: E2E_TABLE_LOAD_TIMEOUT });
        await expect(this.root()).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
        await expect(this.root().getByText('问答日志', { exact: true }).first()).toBeVisible({
            timeout: E2E_TABLE_LOAD_TIMEOUT,
        });
    }

    async switchToTab(tabLabel: string) {
        const activeTab = this.root()
            .locator('.ant-tabs-tab-active, .t-page-tab [aria-selected="true"]')
            // 精确匹配：避免「全部」误命中「全部问答日志」导致未真正切 tab
            .filter({ hasText: new RegExp(`^\\s*${tabLabel}\\s*$`) })
            .first();
        if (await activeTab.isVisible().catch(() => false)) {
            return;
        }

        if (
            tabLabel === '问答日志' &&
            (await this.page.getByText('全部问答日志').first().isVisible().catch(() => false))
        ) {
            return;
        }

        const tab = this.root().locator('.t-page-tab').getByRole('tab', { name: tabLabel });
        await tab.click({ timeout: E2E_ACTION_TIMEOUT });
        await expect(tab).toHaveAttribute('aria-selected', 'true', {
            timeout: E2E_ASSERT_TIMEOUT,
        });
    }

    async openQaLogTab(tabLabel: string) {
        await this.goto();
        await this.switchToTab(tabLabel);
        await this.waitForTableLoaded();
    }

    async filterQaLogByApplicationToday(appName: string) {
        await this.openQaLogTab(basicProtectionMocks.securityAudit.qaLogTab);
        await this.selectTodayIfAvailable();
        await this.selectCommonSearchField(basicProtectionMocks.securityAudit.field);
        await this.selectSearchAppValue(appName);
        await this.applySearch();
        this.filteredAppName = appName;
    }

    async expectNoBasicProtectionQaLogsForApplication(appName: string) {
        if (this.filteredAppName !== appName) {
            await this.filterQaLogByApplicationToday(appName);
        }
        await this.waitForTableLoaded();
        const rows = this.tableBody().locator('tr');
        const rowCount = await rows.count();
        const rowTexts: string[] = [];
        for (let i = 0; i < rowCount; i++) {
            const rowText = (await rows.nth(i).innerText()).replace(/\s+/g, ' ').trim();
            if (!rowText || rowText.includes('暂无数据')) {
                continue;
            }
            rowTexts.push(rowText);
        }

        const attackEvidenceRows = rowTexts.filter(
            (rowText) =>
                rowText.includes(appName) ||
                rowText.includes('/attack-api/') ||
                basicProtectionMocks.riskRows.some((riskName) => rowText.includes(riskName))
        );
        expect(
            attackEvidenceRows,
            `基础防护攻击不应生成问答日志，应用「${appName}」筛选后当前行：${JSON.stringify(rowTexts)}`
        ).toEqual([]);
    }

    /** TableTooltip 刷新图标（iconshuaxin1，位于工具栏第一个 anticon） */
    private refreshIcon(): Locator {
        return this.tableTooltip().locator('.anticon').first();
    }

    private async selectTodayIfAvailable() {
        const todayTrigger = this.root()
            .locator('button, .ant-radio-button-wrapper, .ant-picker, .ant-calendar-picker, .ant-select')
            .filter({ hasText: basicProtectionMocks.securityAudit.dateRange })
            .first();
        if (await todayTrigger.isVisible().catch(() => false)) {
            await todayTrigger.click({ timeout: E2E_ACTION_TIMEOUT }).catch(() => undefined);
            return;
        }

        const dateRangeSelect = this.activeTabPane().locator('.ant-select').first();
        if (!(await dateRangeSelect.isVisible().catch(() => false))) {
            return;
        }
        await dateRangeSelect.click({ timeout: E2E_ACTION_TIMEOUT }).catch(() => undefined);
        const dropdown = this.page
            .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
            .last();
        if (!(await dropdown.isVisible().catch(() => false))) {
            return;
        }
        const option = dropdown
            .locator('.ant-select-dropdown-menu-item, .ant-select-item-option')
            .filter({ hasText: basicProtectionMocks.securityAudit.dateRange })
            .first();
        if (await option.isVisible().catch(() => false)) {
            await option.click({ timeout: E2E_ACTION_TIMEOUT });
        } else {
            await this.page.keyboard.press('Escape');
        }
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
                message: `安全审计问答日志「${fieldName}」检索值控件未渲染`,
            })
            .toBeGreaterThan(1);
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
                    message: `安全审计问答日志未选中大模型应用「${appName}」`,
                }
            )
            .toBe(true);
    }

    private async applySearch() {
        const searchButton = this.activeTabPane()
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
        return this.activeTabPane().locator('.realtime-search-left .ant-input-group').first();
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

    /**
     * 点击列表工具栏 TableTooltip 的刷新图标，重新拉取问答日志列表。
     */
    async refreshQaLogTable() {
        const refreshIcon = this.refreshIcon();
        if (await refreshIcon.isVisible({ timeout: E2E_ASSERT_TIMEOUT }).catch(() => false)) {
            await refreshIcon.click({ timeout: E2E_ACTION_TIMEOUT });
        } else {
            await this.page.reload({ waitUntil: 'domcontentloaded' });
            await this.goto();
        }
        await this.waitForTableLoaded();
    }

    /**
     * 安全审计「全部」tab：轮询断言存在「应用 + 防护措施=阻断 + 请求时间不早于 sendTime」的记录。
     * 访问控制/黑名单等接口级阻断的命中记录落在这里（日志类型=风险告警）。
     * 返回命中行文本。
     */
    async expectBlockedRecordInAllLogs(appName: string, sendTime: RecordedSendTime): Promise<string> {
        return this.expectActionRecordInAllLogs(appName, sendTime, ['阻断']);
    }

    /**
     * 安全审计「全部」tab：轮询断言存在「应用 + 措施命中 actions 之一 + 请求时间不早于 sendTime」的记录。
     * 访问控制/黑名单=阻断；流控=限流/阻断/拒绝/拦截（见 strategyTemplateAccessControlMocks.rateLimitActions），
     * 也可传风险等级（高/中/低风险）作为命中标记。
     * 返回命中行文本。
     */
    async expectActionRecordInAllLogs(
        appName: string,
        sendTime: RecordedSendTime,
        actions: readonly string[]
    ): Promise<string> {
        await this.goto();
        await this.switchToTab('全部');
        await this.waitForTableLoaded();
        let matched = '';
        let lastRows: string[] = [];
        let firstPoll = true;
        await expect
            .poll(
                async () => {
                    // 日志写入有延迟：每轮先等 poll 间隔（3s）再点刷新重查，不跳转页面
                    if (!firstPoll) {
                        await this.refreshQaLogTable().catch(() => undefined);
                        await this.waitForTableLoaded().catch(() => undefined);
                    }
                    firstPoll = false;
                    const rows = this.tableBody().locator('tr.ant-table-row');
                    const count = await rows.count();
                    lastRows = [];
                    for (let i = 0; i < count; i++) {
                        const rowText = (await rows.nth(i).innerText()).replace(/\s+/g, ' ').trim();
                        lastRows.push(rowText);
                        if (!rowText.includes(appName) || !actions.some((a) => rowText.includes(a))) {
                            continue;
                        }
                        // 时间从整行文本提取（首列可能是勾选框，不能直接读 td.first()）
                        const timeMatch = rowText.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
                        if (timeMatch && toMinuteKey(timeMatch[0]) >= sendTime.minuteKey) {
                            matched = rowText;
                            return true;
                        }
                    }
                    return false;
                },
                {
                    timeout: E2E_QA_LOG_POLL_TIMEOUT,
                    intervals: [3_000],
                    message: `「全部」tab 未找到应用「${appName}」时间不早于 ${sendTime.minuteKey} 的「${actions.join('/')}」记录`,
                }
            )
            .toBe(true);
        if (!matched) {
            throw new Error(
                `「全部」tab 未找到应用「${appName}」的「${actions.join('/')}」记录，当前行：${JSON.stringify(lastRows.slice(0, 5))}`
            );
        }
        return matched;
    }

    async waitForTableLoaded() {
        const box = this.tableBox();
        await expect(box).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
        await expect(box.locator('.ant-spin-spinning')).toHaveCount(0, {
            timeout: E2E_TABLE_LOAD_TIMEOUT,
        });
        await expect(
            this.tableBody().locator('tr.ant-table-row').first().or(
                box.locator('.ant-table-placeholder')
            )
        ).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
    }

    private async cellText(cells: Locator, index: number): Promise<string> {
        if (index < 0 || (await cells.count()) <= index) {
            return '';
        }
        return (await cells.nth(index).innerText()).replace(/\s+/g, ' ').trim();
    }

    /** 读取当前 Tab 表格全部表头文案（优先 ant-table-header，避免重复 thead） */
    private async getHeaderTexts(): Promise<string[]> {
        const selectors = [
            '.ant-table-header thead th',
            '.ant-table-thead th',
            'thead th',
        ];
        for (const selector of selectors) {
            const th = this.tableBox().locator(selector);
            const count = await th.count();
            if (count === 0) {
                continue;
            }
            await expect(th.first()).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
            const texts = await th.allInnerTexts();
            const cleaned = texts
                .map((t) => t.replace(/\s+/g, ' ').trim())
                .filter(Boolean);
            if (cleaned.length > 0) {
                return cleaned;
            }
        }
        return [];
    }

    /** 按表头文案解析列索引 */
    private async getColumnIndex(headerText: string): Promise<number> {
        const headers = await this.getHeaderTexts();
        const index = headers.findIndex(
            (text) => text === headerText || text.includes(headerText)
        );
        if (index >= 0) {
            return index;
        }
        throw new Error(
            `未找到表头列「${headerText}」，当前表头: ${JSON.stringify(headers)}`
        );
    }

    /**
     * 在「问答日志」表中按「请求时间」「风险」列精确匹配一行。
     */
    async expectRowWithRequestTimeAndRisk(
        requestTime: string,
        riskName: string,
        requestTimeColumn: string,
        riskColumn: string
    ) {
        await expect(
            this.tableBox().locator('th', { hasText: requestTimeColumn }).first()
        ).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });
        await expect(
            this.tableBox().locator('th', { hasText: riskColumn }).first()
        ).toBeVisible({ timeout: E2E_TABLE_LOAD_TIMEOUT });

        const requestTimeCol = await this.getColumnIndex(requestTimeColumn);
        const riskCol = await this.getColumnIndex(riskColumn);
        const requestMinute = requestTime.slice(0, 16);
        let lastRows: string[] = [];
        let hasRiskRow = false;

        await expect
            .poll(
                async () => {
                    const rows = this.tableBody().locator('tr.ant-table-row');
                    const rowCount = await rows.count();
                    lastRows = [];
                    hasRiskRow = false;

                    if (rowCount === 0) {
                        return true;
                    }

                    for (let i = 0; i < rowCount; i++) {
                        const row = rows.nth(i);
                        const cells = row.locator('td');
                        const reqText = (await cells.nth(requestTimeCol).innerText()).trim();
                        const riskText = (await cells.nth(riskCol).innerText()).trim();
                        lastRows.push(`${reqText} / ${riskText}`);
                        if (riskText.includes(riskName)) {
                            hasRiskRow = true;
                        }
                        if (reqText.slice(0, 16) === requestMinute && riskText.includes(riskName)) {
                            return true;
                        }
                    }

                    if (hasRiskRow) {
                        return true;
                    }

                    await this.refreshQaLogTable();
                    return false;
                },
                {
                    timeout: E2E_TABLE_LOAD_TIMEOUT,
                    message: `未找到请求时间分钟为「${requestMinute}」且风险包含「${riskName}」的问答日志，当前行: ${JSON.stringify(lastRows)}`,
                }
            )
            .toBe(true);
    }

    private async readQaLogRecords(columns: QaLogLookup['columns']): Promise<QaLogRecord[]> {
        const requestTimeCol = await this.getColumnIndex(columns.requestTime);
        const promptCol = await this.getColumnIndex(columns.prompt);
        const appCol = await this.getColumnIndex(columns.app);
        const riskCol = await this.getColumnIndex(columns.risk);
        const riskLevelCol = await this.getColumnIndex(columns.riskLevel);
        const actionCol = await this.getColumnIndex(columns.action);
        const rows = this.tableBody().locator('tr');
        const rowCount = await rows.count();
        const records: QaLogRecord[] = [];
        if (rowCount === 0) {
            const bodyText = (await this.page.locator('body').innerText())
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 800);
            return [
                {
                    requestTime: '',
                    prompt: '',
                    appName: '',
                    risk: '',
                    riskLevel: '',
                    action: '',
                    rowText: `当前页面未读取到问答日志表格行，页面正文：${bodyText}`,
                },
            ];
        }

        for (let i = 0; i < rowCount; i++) {
            const row = rows.nth(i);
            const cells = row.locator('td');
            if ((await cells.count()) === 0) {
                continue;
            }
            const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
            if (!rowText || rowText.includes('暂无数据')) {
                continue;
            }
            records.push({
                requestTime: await this.cellText(cells, requestTimeCol),
                prompt: await this.cellText(cells, promptCol),
                appName: await this.cellText(cells, appCol),
                risk: await this.cellText(cells, riskCol),
                riskLevel: await this.cellText(cells, riskLevelCol),
                action: await this.cellText(cells, actionCol),
                rowText,
            });
        }

        return records;
    }

    private qaLogMatchesLookup(record: QaLogRecord, lookup: QaLogLookup): boolean {
        return (
            this.qaLogIsAtOrAfterSendTime(record, lookup) &&
            record.appName.includes(lookup.appName) &&
            (!lookup.prompt || record.prompt.includes(lookup.prompt))
        );
    }

    private qaLogIsAtOrAfterSendTime(record: QaLogRecord, lookup: QaLogLookup): boolean {
        const requestTime = parseLocalDateTime(record.requestTime);
        const sendTime = parseLocalDateTime(lookup.sendTime.secondKey);

        if (requestTime && sendTime) {
            return (
                requestTime.getTime() >=
                sendTime.getTime() - E2E_QA_LOG_MATCH_TIME_TOLERANCE_MS
            );
        }

        return record.requestTime >= lookup.sendTime.secondKey;
    }

    private qaLogMatchesExpectation(record: QaLogRecord, lookup: QaLogLookup): boolean {
        return (
            this.qaLogMatchesLookup(record, lookup) &&
            (!lookup.expectedRisk || record.risk.includes(lookup.expectedRisk)) &&
            (!lookup.expectedRiskLevel || record.riskLevel.includes(lookup.expectedRiskLevel)) &&
            (!lookup.expectedAction || record.action.includes(lookup.expectedAction))
        );
    }

    private qaLogReadFailureRecord(error: unknown): QaLogRecord {
        return {
            requestTime: '',
            prompt: '',
            appName: '',
            risk: '',
            riskLevel: '',
            action: '',
            rowText: `读取问答日志失败：${error instanceof Error ? error.message : String(error)}`,
        };
    }

    private async refreshQaLogTableForNextPoll() {
        await this.refreshQaLogTable();
    }

    private async prepareForQaLogLookup(options?: QaLogReadOptions) {
        if (options?.tabLabel) {
            await this.openQaLogTab(options.tabLabel);
            return;
        }
        await this.goto();
        await this.waitForTableLoaded();
    }

    private qaLogLookupLabel(lookup: QaLogBatchLookup, index: number): string {
        return (
            lookup.label ??
            lookup.expectedRisk ??
            lookup.prompt ??
            `${lookup.appName} / ${lookup.sendTime.secondKey} / 第${index + 1}条`
        );
    }

    private missingQaLogLookups(
        lookups: QaLogBatchLookup[],
        matchedRecords: Array<QaLogRecord | null>
    ) {
        return lookups
            .map((lookup, index) =>
                matchedRecords[index]
                    ? null
                    : {
                          label: this.qaLogLookupLabel(lookup, index),
                          appName: lookup.appName,
                          prompt: lookup.prompt,
                          risk: lookup.expectedRisk,
                          riskLevel: lookup.expectedRiskLevel,
                          action: lookup.expectedAction,
                          sendTime: lookup.sendTime.secondKey,
                      }
            )
            .filter(Boolean);
    }

    private async waitForQaLogMatches(
        lookups: QaLogBatchLookup[],
        matcher: (record: QaLogRecord, lookup: QaLogLookup) => boolean,
        options: QaLogReadOptions | undefined,
        errorPrefix: string
    ): Promise<QaLogRecord[]> {
        if (lookups.length === 0) {
            return [];
        }

        let lastRecords: QaLogRecord[] = [];
        let matchedRecords: Array<QaLogRecord | null> = lookups.map(() => null);

        await this.prepareForQaLogLookup(options);

        try {
            await expect
                .poll(
                    async () => {
                        try {
                            lastRecords = await this.readQaLogRecords(lookups[0].columns);
                        } catch (error) {
                            lastRecords = [this.qaLogReadFailureRecord(error)];
                            await this.refreshQaLogTableForNextPoll();
                            return false;
                        }

                        matchedRecords = lookups.map(
                            (lookup) =>
                                lastRecords.find((record) => matcher(record, lookup)) ?? null
                        );

                        if (matchedRecords.every(Boolean)) {
                            return true;
                        }

                        await this.refreshQaLogTableForNextPoll();
                        return false;
                    },
                    {
                        timeout: E2E_QA_LOG_POLL_TIMEOUT,
                        intervals: [E2E_QA_LOG_POLL_INTERVAL_MS],
                    }
                )
                .toBe(true);
        } catch (error) {
            throw new Error(
                `${errorPrefix}：${JSON.stringify({
                    missing: this.missingQaLogLookups(lookups, matchedRecords),
                    currentRows: lastRecords,
                })}`
            );
        }

        return matchedRecords as QaLogRecord[];
    }

    async waitForQaLogRecords(
        lookups: QaLogBatchLookup[],
        options?: QaLogReadOptions
    ): Promise<QaLogRecord[]> {
        return this.waitForQaLogMatches(
            lookups,
            (record, lookup) => this.qaLogMatchesLookup(record, lookup),
            options,
            '未找到符合基础条件的问答日志'
        );
    }

    async expectQaLogRecords(
        lookups: QaLogBatchLookup[],
        options?: QaLogReadOptions
    ): Promise<QaLogRecord[]> {
        return this.waitForQaLogMatches(
            lookups,
            (record, lookup) => this.qaLogMatchesExpectation(record, lookup),
            options,
            '未找到符合预期的问答日志'
        );
    }
}
