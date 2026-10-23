/**
 * scan-ops-rule-engine 单元测试。
 */
import { test, expect } from '@playwright/test';
import { recognizeByRules } from './scan-ops-rule-engine';
import type { DomInfo } from './dom-extractor';
import type { AgentConfig } from '../config/agent-config';

function createTestConfig(overrides?: Partial<AgentConfig>): AgentConfig {
    return {
        titleBarClasses: ['.custom-titlebar', '.page-title'],
        searchInputContextClasses: ['.custom-search-left', '.ant-input-search'],
        ...overrides,
    };
}

test('规则模式识别搜索框和新增按钮', () => {
    const dom: DomInfo = {
        url: 'http://example.com/#/risk-warning',
        title: '风险告警',
        elements: [
            { tag: 'h1', selector: 'h1', text: '风险告警', visible: true, interactable: false, isGlobalNav: false },
            { tag: 'input', selector: 'input.search', placeholder: '请输入关键字搜索', type: 'text', visible: true, interactable: true, isGlobalNav: false },
            { tag: 'button', selector: 'button.search-btn', text: '查询', visible: true, interactable: true, isGlobalNav: false },
            { tag: 'button', selector: 'button.add', text: '新增', visible: true, interactable: true, isGlobalNav: false },
        ],
    };

    const result = recognizeByRules(dom);

    expect(result.pageLocators.map((l) => l.name)).toEqual(
        expect.arrayContaining(['pageHeading', 'searchInput', 'searchButton', 'addButton'])
    );
    expect(result.opsFunctions.map((f) => f.name)).toEqual(
        expect.arrayContaining(['searchByKeyword', 'clickAddButton'])
    );
});

test('规则模式对空 DOM 返回空结果', () => {
    const dom: DomInfo = { url: 'http://example.com', title: '空页面', elements: [] };
    const result = recognizeByRules(dom);
    expect(result.pageLocators).toHaveLength(0);
    expect(result.opsFunctions).toHaveLength(0);
});

test('规则模式支持传入自定义页面实体类名', () => {
    const dom: DomInfo = {
        url: 'http://example.com/#/risk-warning',
        title: '风险告警',
        elements: [
            { tag: 'input', selector: 'input.search', placeholder: '请输入关键字', type: 'text', visible: true, interactable: true, isGlobalNav: false },
            { tag: 'button', selector: 'button.search-btn', text: '查询', visible: true, interactable: true, isGlobalNav: false },
            { tag: 'button', selector: 'button.add', text: '新增', visible: true, interactable: true, isGlobalNav: false },
        ],
    };

    const result = recognizeByRules(dom, 'RiskWarningPage');

    expect(result.opsFunctions.map((f) => f.body)).toEqual(
        expect.arrayContaining([
            expect.stringContaining('new RiskWarningPage(page)'),
            expect.stringContaining('new RiskWarningPage(page)'),
        ])
    );
});

test('规则模式识别刷新按钮和数据表格', () => {
    const dom: DomInfo = {
        url: 'http://example.com/#/list',
        title: '列表页',
        elements: [
            { tag: 'h1', selector: 'h1', text: '列表页', visible: true, interactable: false, isGlobalNav: false },
            { tag: 'input', selector: 'input.search', placeholder: '请输入关键字', type: 'text', visible: true, interactable: true, isGlobalNav: false },
            { tag: 'button', selector: 'button.refresh', text: '刷新', visible: true, interactable: true, isGlobalNav: false },
            { tag: 'table', selector: 'table.data', visible: true, interactable: false, isGlobalNav: false },
        ],
    };

    const result = recognizeByRules(dom);

    expect(result.pageLocators.map((l) => l.name)).toEqual(
        expect.arrayContaining(['pageHeading', 'searchInput', 'refreshButton', 'dataTable'])
    );
    expect(result.opsFunctions.map((f) => f.name)).toEqual(
        expect.arrayContaining(['clickRefreshButton'])
    );
});

test('规则模式跳过 isGlobalNav: true 的元素', () => {
    const dom: DomInfo = {
        url: 'http://example.com/#/risk-warning',
        title: '风险告警',
        elements: [
            { tag: 'h1', selector: 'h1.global-title', text: '全局标题', visible: true, interactable: false, isGlobalNav: true },
            { tag: 'input', selector: 'input.global-search', placeholder: '请输入关键字搜索', type: 'text', visible: true, interactable: true, isGlobalNav: true },
            { tag: 'button', selector: 'button.global-add', text: '新增', visible: true, interactable: true, isGlobalNav: true },
            { tag: 'table', selector: 'table.global-table', visible: true, interactable: false, isGlobalNav: true },
        ],
    };

    const result = recognizeByRules(dom);

    expect(result.pageLocators).toHaveLength(0);
    expect(result.opsFunctions).toHaveLength(0);
});

test('规则模式从配置中的 titleBarClasses 识别页面标题', () => {
    const dom: DomInfo = {
        url: 'http://example.com/#/risk-strategy',
        title: '风险策略',
        elements: [
            {
                tag: 'div',
                selector: '.page-strategy .custom-titlebar',
                class: 'custom-titlebar',
                text: '风险策略',
                visible: true,
                interactable: false,
                isGlobalNav: false,
                contextClass: 'page-strategy',
            },
        ],
    };
    const result = recognizeByRules(dom, 'RiskStrategyPage', createTestConfig());
    expect(result.pageLocators.some((l) => l.name === 'pageHeading')).toBe(true);
});

test('规则模式通过 contextClass 识别 .ant-input-search 搜索框及查询按钮', () => {
    const dom: DomInfo = {
        url: 'http://example.com/#/risk-strategy',
        title: '风险策略',
        elements: [
            {
                tag: 'div',
                selector: '.page-strategy .custom-titlebar',
                class: 'custom-titlebar',
                text: '风险策略',
                visible: true,
                interactable: false,
                isGlobalNav: false,
                contextClass: 'page-strategy',
            },
            {
                tag: 'input',
                selector: '.ant-input-search input',
                type: 'text',
                placeholder: '请输入关键字',
                visible: true,
                interactable: true,
                isGlobalNav: false,
                contextClass: 'ant-input-search',
            },
            {
                tag: 'button',
                selector: '.ant-input-search button',
                text: '查询',
                visible: true,
                interactable: true,
                isGlobalNav: false,
                contextClass: 'ant-input-search',
            },
            { tag: 'button', selector: 'button.add', text: '新增', visible: true, interactable: true, isGlobalNav: false },
        ],
    };
    const result = recognizeByRules(dom, 'RiskStrategyPage', createTestConfig());
    expect(result.pageLocators.map((l) => l.name)).toEqual(
        expect.arrayContaining(['pageHeading', 'searchInput', 'searchButton', 'addButton'])
    );
    expect(result.opsFunctions.map((f) => f.name)).toEqual(
        expect.arrayContaining(['searchByKeyword', 'clickAddButton'])
    );
});

test('规则模式优先识别 .table-box .ant-table', () => {
    const dom: DomInfo = {
        url: 'http://example.com/#/risk-strategy',
        title: '风险策略',
        elements: [
            {
                tag: 'div',
                selector: '.table-box .ant-table',
                class: 'ant-table',
                visible: true,
                interactable: false,
                isGlobalNav: false,
                contextClass: 'table-box',
            },
            {
                tag: 'div',
                selector: '.other .ant-table',
                class: 'ant-table',
                visible: true,
                interactable: false,
                isGlobalNav: false,
            },
            {
                tag: 'div',
                selector: '.table-box',
                class: 'table-box',
                visible: true,
                interactable: false,
                isGlobalNav: false,
            },
        ],
    };
    const result = recognizeByRules(dom, 'RiskStrategyPage');
    const dataTable = result.pageLocators.find((l) => l.name === 'dataTable');
    expect(dataTable?.selector).toBe('.table-box .ant-table');
});

test('规则模式从 .custom-search-left 识别搜索框（配置化）', () => {
    const dom: DomInfo = {
        url: 'http://example.com/#/risk-warning',
        title: '风险告警',
        elements: [
            {
                tag: 'input',
                selector: '.custom-search-left input',
                type: 'text',
                placeholder: '请输入关键字',
                visible: true,
                interactable: true,
                isGlobalNav: false,
                contextClass: 'custom-search-left',
            },
            {
                tag: 'button',
                selector: '.custom-search-left button',
                text: '查询',
                visible: true,
                interactable: true,
                isGlobalNav: false,
                contextClass: 'custom-search-left',
            },
        ],
    };
    const result = recognizeByRules(dom, 'RiskWarningPage', createTestConfig());
    expect(result.pageLocators.map((l) => l.name)).toEqual(
        expect.arrayContaining(['searchInput', 'searchButton'])
    );
    expect(result.opsFunctions.map((f) => f.name)).toContain('searchByKeyword');
});
