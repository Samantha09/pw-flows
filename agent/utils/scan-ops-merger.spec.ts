import { test, expect } from '@playwright/test';
import { mergePageEntity, mergeOps } from './scan-ops-merger';
import type { ScanOpsResult } from './scan-ops.types';

const result: ScanOpsResult = {
    pageLocators: [{ name: 'pageHeading', selector: '.page-title', description: '页面标题' }],
    opsFunctions: [
        {
            name: 'searchByKeyword',
            parameters: 'page: Page, keyword: string',
            body: "const p = new RiskWarningPage(page);\nawait p.searchInput.fill(keyword);\nawait p.searchButton.click();",
        },
    ],
};

test('mergePageEntity 替换已存在定位器', () => {
    const existing = `
export class RiskWarningPage {
    constructor(private readonly page: Page) {}

    get pageHeading(): Locator {
        return this.page.locator('body');
    }
}
`;
    const merged = mergePageEntity(existing, result, 'RiskWarningPage');
    expect(merged).toContain(".page-title");
    expect(merged).not.toContain("this.page.locator('body')");
});

test('mergePageEntity 新增不存在的 getter', () => {
    const existing = `
export class RiskWarningPage {
    constructor(private readonly page: Page) {}
}
`;
    const merged = mergePageEntity(existing, result, 'RiskWarningPage');
    expect(merged).toContain("get pageHeading(): Locator");
    expect(merged).toContain(".page-title");
});

test('mergePageEntity 在没有构造函数时也能插入 getter', () => {
    const existing = `
export class RiskWarningPage {
    async navigateViaMenu(page: Page) {}
}
`;
    const merged = mergePageEntity(existing, result, 'RiskWarningPage');
    expect(merged).toContain("get pageHeading(): Locator");
    expect(merged.match(/get pageHeading/g)?.length).toBe(1);
});

test('mergePageEntity 支持常见构造函数变体', () => {
    const existing = `
export class RiskWarningPage {
    constructor(
        private readonly page: Page,
        private readonly config: Config,
    ) {}
}
`;
    const merged = mergePageEntity(existing, result, 'RiskWarningPage');
    expect(merged).toContain("get pageHeading(): Locator");
    expect(merged.indexOf('get pageHeading')).toBeGreaterThan(existing.indexOf('constructor'));
});

test('mergeOps 替换占位函数', () => {
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    // TODO: 录制后补充
    console.log('searchByKeyword 占位：', keyword);
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).not.toContain('console.log');
});

test('mergeOps 不覆盖已手动实现的函数', () => {
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    await page.locator('input').fill(keyword);
    await page.locator('button').click();
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain("await page.locator('input').fill(keyword)");
    expect(merged).not.toContain('await p.searchInput.fill(keyword)');
});

test('mergeOps 新增不存在的 ops 函数', () => {
    const existing = `
export async function otherFunction(page: Page): Promise<void> {
    // TODO
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain('export async function searchByKeyword');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
});

test('mergeOps 正确替换含嵌套大括号的占位函数', () => {
    const nestedResult: ScanOpsResult = {
        pageLocators: [],
        opsFunctions: [
            {
                name: 'searchByKeyword',
                parameters: 'page: Page, keyword: string',
                body: "const p = new RiskWarningPage(page);\nawait p.searchInput.fill(keyword);\nawait p.searchButton.click();",
            },
        ],
    };
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<Record<string, boolean>> {
    // TODO
    {
        console.log('placeholder');
    }
}
`;
    const merged = mergeOps(existing, nestedResult, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).not.toContain('console.log');
    expect(merged.match(/export async function searchByKeyword/g)?.length).toBe(1);
});

test('mergePageEntity 同时合并多个 locator', () => {
    const multiLocatorResult: ScanOpsResult = {
        pageLocators: [
            { name: 'pageHeading', selector: '.page-title', description: '页面标题' },
            { name: 'searchInput', selector: '#keyword', description: '搜索框' },
        ],
        opsFunctions: [],
    };
    const existing = `
export class RiskWarningPage {
    constructor(private readonly page: Page) {}
}
`;
    const merged = mergePageEntity(existing, multiLocatorResult, 'RiskWarningPage');
    expect(merged).toContain(".page-title");
    expect(merged).toContain("#keyword");
    expect(merged).toContain("get pageHeading(): Locator");
    expect(merged).toContain("get searchInput(): Locator");
});

test('mergeOps 同时合并多个 ops 函数', () => {
    const multiFnResult: ScanOpsResult = {
        pageLocators: [],
        opsFunctions: [
            {
                name: 'searchByKeyword',
                parameters: 'page: Page, keyword: string',
                body: "const p = new RiskWarningPage(page);\nawait p.searchInput.fill(keyword);",
            },
            {
                name: 'resetFilter',
                parameters: 'page: Page',
                body: "const p = new RiskWarningPage(page);\nawait p.resetButton.click();",
            },
        ],
    };
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    // TODO
}
`;
    const merged = mergeOps(existing, multiFnResult, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).toContain('export async function resetFilter');
    expect(merged).toContain('await p.resetButton.click()');
});

test('mergeOps 识别多种占位形式', () => {
    const placeholderBodies = [
        `throw new Error('Not implemented');`,
        `throw new Error('待实现');`,
        `// fixme`,
        `// FIXME: 录制后补充`,
        `// 占位`,
        ``,
    ];

    for (const body of placeholderBodies) {
        const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    ${body}
}
`;
        const merged = mergeOps(existing, result, 'RiskWarningPage');
        expect(merged).toContain('await p.searchInput.fill(keyword)');
    }
});

test('mergeOps 支持返回类型含大括号的函数', () => {
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<{success: boolean}> {
    // TODO
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).not.toContain('// TODO');
});

test('mergeOps 支持返回类型含嵌套大括号的函数', () => {
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<Record<string, {x: number}>> {
    // 占位
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).not.toContain('// 占位');
});

test('mergeOps 支持无显式返回类型的函数', () => {
    const existing = `
export async function searchByKeyword(page: Page, keyword: string) {
    // fixme
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).not.toContain('// fixme');
});

test('mergePageEntity 支持返回类型含大括号的 getter', () => {
    const existing = `
export class RiskWarningPage {
    constructor(private readonly page: Page) {}

    get pageHeading(): Promise<{selector: string}> {
        return this.page.locator('body');
    }
}
`;
    const merged = mergePageEntity(existing, result, 'RiskWarningPage');
    expect(merged).toContain(".page-title");
    expect(merged).not.toContain("this.page.locator('body')");
});

test('mergeOps 不覆盖含实际代码的函数', () => {
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    // some comment
    await page.locator('input').fill(keyword);
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain("await page.locator('input').fill(keyword)");
    expect(merged).not.toContain('await p.searchInput.fill(keyword)');
});

test('mergeOps 支持返回类型含箭头函数类型', () => {
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<() => void> {
    // TODO
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).not.toContain('// TODO');
});

test('mergeOps 支持返回类型含箭头函数类型与对象字面量嵌套', () => {
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<(x: string) => { y: number }> {
    // 占位
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).not.toContain('// 占位');
});

test('mergeOps 不覆盖 throw 待实现后仍有实际代码的函数', () => {
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    throw new Error('Not implemented');
    await page.locator('input').fill(keyword);
}
`;
    const merged = mergeOps(existing, result, 'RiskWarningPage');
    expect(merged).toContain("await page.locator('input').fill(keyword)");
    expect(merged).not.toContain('await p.searchInput.fill(keyword)');
});

test('mergePageEntity 支持单行空类', () => {
    const existing = `export class RiskWarningPage {}`;
    const merged = mergePageEntity(existing, result, 'RiskWarningPage');
    expect(merged).toContain("get pageHeading(): Locator");
    expect(merged).toContain(".page-title");
});

test('mergeOps 替换含 if/try 嵌套大括号的占位函数', () => {
    const nestedResult: ScanOpsResult = {
        pageLocators: [],
        opsFunctions: [
            {
                name: 'searchByKeyword',
                parameters: 'page: Page, keyword: string',
                body: "const p = new RiskWarningPage(page);\nawait p.searchInput.fill(keyword);\nawait p.searchButton.click();",
            },
        ],
    };
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    // TODO
    if (keyword) {
        console.log('has keyword');
    }
    try {
        console.log('try');
    } catch (e) {
        console.log('catch');
    }
}
`;
    const merged = mergeOps(existing, nestedResult, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).not.toContain("console.log('has keyword')");
    expect(merged).not.toContain("console.log('try')");
    expect(merged).not.toContain("console.log('catch')");
    expect(merged.match(/export async function searchByKeyword/g)?.length).toBe(1);
});

test('mergeOps 参数含联合类型时不产生重复函数', () => {
    const unionResult: ScanOpsResult = {
        pageLocators: [],
        opsFunctions: [
            {
                name: 'searchByKeyword',
                parameters: 'page: Page, keyword: string | number',
                body: "const p = new RiskWarningPage(page);\nawait p.searchInput.fill(String(keyword));",
            },
        ],
    };
    const existing = `
export async function searchByKeyword(page: Page, keyword: string | number): Promise<void> {
    // TODO
}
`;
    const merged = mergeOps(existing, unionResult, 'RiskWarningPage');
    expect(merged).toContain('await p.searchInput.fill(String(keyword))');
    expect(merged).not.toContain('// TODO');
    expect(merged.match(/export async function searchByKeyword/g)?.length).toBe(1);
});

test('mergeOps 返回类型含嵌套泛型 Record<string, boolean> 时不误判', () => {
    const recordResult: ScanOpsResult = {
        pageLocators: [],
        opsFunctions: [
            {
                name: 'checkVisibility',
                parameters: 'page: Page',
                body: "const p = new RiskWarningPage(page);\nreturn await p.pageHeading.isVisible();",
            },
        ],
    };
    const existing = `
export async function checkVisibility(page: Page): Promise<Record<string, boolean>> {
    // 占位
}
`;
    const merged = mergeOps(existing, recordResult, 'RiskWarningPage');
    expect(merged).toContain('return await p.pageHeading.isVisible()');
    expect(merged).not.toContain('// 占位');
    expect(merged.match(/export async function checkVisibility/g)?.length).toBe(1);
});

test('mergeOps 函数体含正则字面量 /\\{/ 时不误判', () => {
    const regexResult: ScanOpsResult = {
        pageLocators: [],
        opsFunctions: [
            {
                name: 'searchByKeyword',
                parameters: 'page: Page, keyword: string',
                body: "const p = new RiskWarningPage(page);\nconst braceRegex = /\\{/;\nawait p.searchInput.fill(keyword);",
            },
        ],
    };
    const existing = `
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    // TODO
}
`;
    const merged = mergeOps(existing, regexResult, 'RiskWarningPage');
    expect(merged).toContain('const braceRegex = /\\{/');
    expect(merged).toContain('await p.searchInput.fill(keyword)');
    expect(merged).not.toContain('// TODO');
});

test('mergeOps 删除未匹配到的占位函数', () => {
    const newResult: ScanOpsResult = {
        pageLocators: [],
        opsFunctions: [
            {
                name: 'openCommonSearch',
                parameters: 'page: Page',
                body: 'const p = new RiskWarningPage(page);\nawait p.commonSearchButton.click();',
            },
        ],
    };
    const existing = `
/** 按关键字搜索。 */
export async function searchByKeyword(page: Page, keyword: string): Promise<void> {
    // TODO: 录制后补充搜索输入框定位和断言
    console.log('searchByKeyword 占位：', keyword);
}

/** 点击新增按钮。 */
export async function clickAddButton(page: Page): Promise<void> {
    // TODO: 录制后补充新增按钮定位和点击
    console.log('clickAddButton 占位');
}
`;
    const merged = mergeOps(existing, newResult, 'RiskWarningPage');
    expect(merged).toContain('export async function openCommonSearch');
    expect(merged).not.toContain('searchByKeyword');
    expect(merged).not.toContain('clickAddButton');
    expect(merged).not.toContain('TODO');
});

test('mergeOps 不删除未匹配到的非占位函数', () => {
    const newResult: ScanOpsResult = {
        pageLocators: [],
        opsFunctions: [],
    };
    const existing = `
export async function manuallyImplemented(page: Page): Promise<void> {
    await page.locator('input').fill('test');
}
`;
    const merged = mergeOps(existing, newResult, 'RiskWarningPage');
    expect(merged).toContain('export async function manuallyImplemented');
    expect(merged).toContain("await page.locator('input').fill('test')");
});
