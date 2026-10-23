/**
 * 把录制得到的事件列表转换成可运行的 Playwright TypeScript 脚本（recorder raw 风格）。
 */
import type { RecordedAction } from './page-recorder';

function escapeSingleQuotes(text: string): string {
    return text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function truncate(text: string | undefined, max = 80): string | undefined {
    if (!text) return undefined;
    const t = text.trim();
    return t.length > max ? t.slice(0, max) + '…' : t;
}

/** 根据 RecordedAction 的目标信息生成一个相对稳定的 Playwright 定位器代码。 */
export function buildLocator(action: RecordedAction): string {
    const t = action.target;
    if (t.selector) {
        return `page.locator('${escapeSingleQuotes(t.selector)}').first()`;
    }
    if (t.dataTestid) {
        return `page.getByTestId('${escapeSingleQuotes(t.dataTestid)}')`;
    }
    if (t.id) {
        return `page.locator('#${escapeSingleQuotes(t.id)}')`;
    }
    if (t.ariaLabel) {
        const role = t.role && t.role !== 'generic' ? t.role : 'button';
        return `page.getByRole('${role}', { name: '${escapeSingleQuotes(t.ariaLabel)}' })`;
    }
    if (t.placeholder) {
        return `page.getByPlaceholder('${escapeSingleQuotes(t.placeholder)}')`;
    }
    if (t.text) {
        const text = truncate(t.text, 60);
        if (text) {
            return `page.getByText('${escapeSingleQuotes(text)}').first()`;
        }
    }
    if (t.class) {
        const cls = t.class
            .split(/\s+/)
            .filter((c) => c && !c.startsWith('ant-') && !c.startsWith('pro-'))
            .slice(0, 2)
            .join('.');
        if (cls) {
            return `page.locator('.${escapeSingleQuotes(cls)}')`;
        }
    }
    return `page.locator('${t.tag}').first()`;
}

export interface BuildSpecOptions {
    /** 生成的测试用例名称 */
    testName?: string;
    /** 额外注释说明 */
    description?: string;
}

/** 把动作列表生成一段可直接运行的 Playwright Test 代码。 */
export function buildRecordedSpec(actions: RecordedAction[], options: BuildSpecOptions = {}): string {
    const testName = options.testName ?? '录制回放';
    const lines: string[] = [];
    lines.push(`import { test } from '@playwright/test';`);
    lines.push('');
    const desc = options.description ? ` // ${options.description}` : '';
    lines.push(`test('${escapeSingleQuotes(testName)}', async ({ page }) => {${desc}}`);

    let lastUrl = '';
    for (const action of actions) {
        if (action.type === 'navigate') {
            // 只有第一条入口允许使用 page.goto；应用内的 hashchange 等跳转应通过点击菜单/Tab 完成
            if (!lastUrl && action.value) {
                lines.push(`  await page.goto('${escapeSingleQuotes(action.value)}');`);
                lastUrl = action.value;
            }
            continue;
        }

        const locator = buildLocator(action);
        const comment = action.target.text ? ` // ${truncate(action.target.text, 40)}` : '';

        if (action.type === 'click' || action.type === 'tab') {
            lines.push(`  await ${locator}.click();${comment}`);
        } else if (action.type === 'fill') {
            const value = escapeSingleQuotes(action.value ?? '');
            lines.push(`  await ${locator}.fill('${value}');${comment}`);
        } else if (action.type === 'select') {
            const value = escapeSingleQuotes(action.value ?? '');
            lines.push(`  await ${locator}.selectOption('${value}');${comment}`);
        } else if (action.type === 'keydown') {
            const key = escapeSingleQuotes(action.key ?? 'Enter');
            lines.push(`  await ${locator}.press('${key}');${comment}`);
        }
    }

    lines.push('});');
    return lines.join('\n') + '\n';
}

/** 生成一段不含 test 框架的纯函数脚本（用于复用到 route 或 ops 中）。 */
export function buildRecordedFunction(
    actions: RecordedAction[],
    functionName: string,
    options: { description?: string } = {}
): string {
    const lines: string[] = [];
    lines.push(`import type { Page } from '@playwright/test';`);
    lines.push('');
    if (options.description) {
        lines.push(`/** ${options.description} */`);
    }
    lines.push(`export async function ${functionName}(page: Page): Promise<void> {`);

    let lastUrl = '';
    for (const action of actions) {
        if (action.type === 'navigate') {
            // 只有第一条入口允许使用 page.goto；应用内的 hashchange 等跳转应通过点击菜单/Tab 完成
            if (!lastUrl && action.value) {
                lines.push(`  await page.goto('${escapeSingleQuotes(action.value)}');`);
                lastUrl = action.value;
            }
            continue;
        }
        const locator = buildLocator(action);
        const comment = action.target.text ? ` // ${truncate(action.target.text, 40)}` : '';
        if (action.type === 'click' || action.type === 'tab') {
            lines.push(`  await ${locator}.click();${comment}`);
        } else if (action.type === 'fill') {
            const value = escapeSingleQuotes(action.value ?? '');
            lines.push(`  await ${locator}.fill('${value}');${comment}`);
        } else if (action.type === 'select') {
            const value = escapeSingleQuotes(action.value ?? '');
            lines.push(`  await ${locator}.selectOption('${value}');${comment}`);
        } else if (action.type === 'keydown') {
            const key = escapeSingleQuotes(action.key ?? 'Enter');
            lines.push(`  await ${locator}.press('${key}');${comment}`);
        }
    }

    lines.push('}');
    return lines.join('\n') + '\n';
}
