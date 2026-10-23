/**
 * scan-ops 规则识别引擎。
 * 基于 DOM 特征规则识别页面基础元素与可复用操作函数。
 */
import type { DomInfo, DomElementInfo } from './dom-extractor';
import type { ScanOpsFunction, ScanOpsPageLocator, ScanOpsResult } from './scan-ops.types';
import { loadAgentConfig, getConfigValue, type AgentConfig } from '../config/agent-config';

/**
 * 基于 DOM 特征规则识别页面基础元素。
 * 识别失败时返回空数组，不抛出异常。
 *
 * @param dom - 由 dom-extractor 采集的页面 DOM 信息
 * @param className - 可选的页面实体类名；未传入时从 dom.title 推断
 * @param config - 可选的 Agent 配置；未传入时从 loadAgentConfig() 读取
 * @returns 识别出的页面定位器和 ops 函数
 */
/** 附近元素距离阈值（像素）。 */
const NEARBY_DISTANCE_THRESHOLD = 200;

export function recognizeByRules(dom: DomInfo, className?: string, config?: AgentConfig): ScanOpsResult {
    const cfg = config ?? loadAgentConfig();
    const pageLocators: ScanOpsPageLocator[] = [];
    const opsFunctions: ScanOpsFunction[] = [];

    const heading = findPageHeading(dom, cfg);
    if (heading) {
        pageLocators.push({ name: 'pageHeading', selector: heading.selector ?? '', description: '页面标题' });
    }

    const searchInput = findSearchInput(dom, cfg);
    const searchButton = findSearchButton(dom, searchInput);
    if (searchInput) {
        pageLocators.push({ name: 'searchInput', selector: searchInput.selector ?? '', description: '搜索输入框' });
    }
    if (searchButton) {
        pageLocators.push({ name: 'searchButton', selector: searchButton.selector ?? '', description: '查询按钮' });
    }

    const addButton = findButtonByText(dom, ['新增', '添加', '创建']);
    if (addButton) {
        pageLocators.push({ name: 'addButton', selector: addButton.selector ?? '', description: '新增按钮' });
    }

    const refreshButton = findButtonByText(dom, ['刷新']);
    if (refreshButton) {
        pageLocators.push({ name: 'refreshButton', selector: refreshButton.selector ?? '', description: '刷新按钮' });
    }

    const dataTable = findDataTable(dom);
    if (dataTable) {
        pageLocators.push({ name: 'dataTable', selector: dataTable.selector ?? '', description: '数据表格' });
    }

    const resolvedClassName = className || inferClassName(dom);

    if (searchInput && searchButton) {
        opsFunctions.push({
            name: 'searchByKeyword',
            parameters: 'page: Page, keyword: string',
            body: `const p = new ${resolvedClassName}(page);\nawait p.searchInput.fill(keyword);\nawait p.searchButton.click();`,
        });
    }

    if (addButton) {
        opsFunctions.push({
            name: 'clickAddButton',
            parameters: 'page: Page',
            body: `const p = new ${resolvedClassName}(page);\nawait p.addButton.click();`,
        });
    }

    if (refreshButton) {
        opsFunctions.push({
            name: 'clickRefreshButton',
            parameters: 'page: Page',
            body: `const p = new ${resolvedClassName}(page);\nawait p.refreshButton.click();`,
        });
    }

    return { pageLocators, opsFunctions };
}

/** 查找页面标题元素。 */
function findPageHeading(dom: DomInfo, config: AgentConfig): DomElementInfo | undefined {
    const titleBarClasses = getConfigValue(config, 'titleBarClasses');
    return dom.elements.find((el) => {
        if (el.isGlobalNav) return false;
        if (el.tag === 'h1') return true;
        if (el.class?.includes('page-title') || el.class?.includes('t-page-title')) return true;
        return titleBarClasses.some((cls) => {
            const className = cls.replace(/^\./, '');
            return el.class?.includes(className);
        });
    });
}

/** 查找搜索输入框。 */
function findSearchInput(dom: DomInfo, config: AgentConfig): DomElementInfo | undefined {
    const searchInputContextClasses = getConfigValue(config, 'searchInputContextClasses');
    return dom.elements.find((el) => {
        if (el.isGlobalNav) return false;
        if (el.tag !== 'input') return false;
        if (el.type !== 'text' && el.type !== 'search') return false;
        if (el.class?.includes('ant-select-search__field')) return false;
        const contextMatch = searchInputContextClasses.some((cls) => {
            const className = cls.replace(/^\./, '');
            return el.contextClass?.includes(className);
        });
        return (
            el.placeholder?.includes('搜索') ||
            el.placeholder?.includes('查询') ||
            el.placeholder?.includes('关键字') ||
            el.placeholder?.includes('请选择') ||
            el.class?.includes('search') ||
            el.contextClass?.includes('ant-input-search') ||
            el.contextClass?.includes('search') ||
            contextMatch
        );
    });
}

/** 根据输入框查找附近的查询按钮。 */
function findSearchButton(dom: DomInfo, input: DomElementInfo | undefined): DomElementInfo | undefined {
    if (!input) return undefined;
    return dom.elements.find((el) =>
        !el.isGlobalNav &&
        el.tag === 'button' &&
        (el.text?.includes('查询') || el.text?.includes('搜索') || el.text?.includes('检索')) &&
        isNearby(input, el)
    );
}

/** 根据按钮文本查找按钮。 */
function findButtonByText(dom: DomInfo, texts: string[]): DomElementInfo | undefined {
    return dom.elements.find((el) =>
        !el.isGlobalNav &&
        el.tag === 'button' &&
        texts.some((t) => el.text?.includes(t))
    );
}

/** 查找数据表格。 */
function findDataTable(dom: DomInfo): DomElementInfo | undefined {
    const candidates = dom.elements.filter((el) =>
        !el.isGlobalNav &&
        (
            el.tag === 'table' ||
            el.class?.includes('el-table') ||
            el.class?.includes('ant-table') ||
            el.class?.includes('table-box')
        )
    );
    if (candidates.length === 0) return undefined;

    const score = (el: DomElementInfo): number => {
        let s = 0;
        if (el.class?.includes('ant-table') && el.contextClass?.includes('table-box')) s += 100;
        if (el.tag === 'table' && el.contextClass?.includes('table-box')) s += 90;
        if (el.class?.includes('ant-table')) s += 50;
        if (el.tag === 'table') s += 40;
        if (el.class?.includes('table-box')) s += 30;
        if (el.class?.includes('el-table')) s += 20;
        return s;
    };

    return candidates.sort((a, b) => score(b) - score(a))[0];
}

/** 推断页面实体类名，供规则模式生成 ops 函数体使用。 */
function inferClassName(dom: DomInfo): string {
    const title = dom.title || 'Page';
    return title.replace(/[^\w一-龥]/g, '') + 'Page';
}

/** 简单判断两个元素是否在 DOM 顺序上相近。
 *  优先使用 bbox 中心点距离判断；无位置信息时降级为宽松匹配，默认认为相近。
 */
function isNearby(a: DomElementInfo, b: DomElementInfo): boolean {
    if (a.bbox && b.bbox) {
        const aCenter = { x: a.bbox.x + a.bbox.width / 2, y: a.bbox.y + a.bbox.height / 2 };
        const bCenter = { x: b.bbox.x + b.bbox.width / 2, y: b.bbox.y + b.bbox.height / 2 };
        const distance = Math.hypot(aCenter.x - bCenter.x, aCenter.y - bCenter.y);
        // 同一行附近或纵向相邻则认为相近
        return distance < NEARBY_DISTANCE_THRESHOLD;
    }
    return true;
}
