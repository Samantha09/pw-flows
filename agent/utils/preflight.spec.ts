import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { preflightGeneratedFiles } from './preflight';

function tmp(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pre-'));
}

test('语法正确的文件且无相对导入 → ok', () => {
    const root = tmp();
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.route.ts', content: `export async function runX(page: any) { await page.title(); }` }],
        { root }
    );
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
});

test('裸包名导入（@playwright/test）不被判为模块无法解析', () => {
    const root = tmp();
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.route.ts', content: `import { test } from '@playwright/test';\nexport const a = test;` }],
        { root }
    );
    expect(r.ok).toBe(true);
});

test('相对导入目标不存在 → 报模块无法解析', () => {
    const root = tmp();
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.route.ts', content: `import { test } from '../../../fixtures';\nexport const a = test;` }],
        { root }
    );
    expect(r.ok).toBe(false);
    expect(r.failures[0].title).toBe('模块无法解析');
});

test('相对导入指向的 .ts 文件存在 → 解析成功', () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, 'routes'), { recursive: true });
    fs.writeFileSync(path.join(root, 'routes', 'y.route.ts'), 'export const y = 1;');
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.spec.ts', content: `import { y } from './y.route';\nexport const a = y;` }],
        { root }
    );
    expect(r.ok).toBe(true);
});

test('相对导入指向目录 index.ts → 解析成功', () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, 'routes', 'z'), { recursive: true });
    fs.writeFileSync(path.join(root, 'routes', 'z', 'index.ts'), 'export const z = 1;');
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.spec.ts', content: `import { z } from './z';\nexport const a = z;` }],
        { root }
    );
    expect(r.ok).toBe(true);
});

test('语法错误 → 报语法错误', () => {
    const root = tmp();
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.route.ts', content: `export async function runX( {` }],
        { root }
    );
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.title === '语法错误')).toBe(true);
});
