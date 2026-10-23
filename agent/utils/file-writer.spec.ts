import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { writeGeneratedFile } from './file-writer';

test('writeGeneratedFile creates file under custom root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-fw-'));
    const full = writeGeneratedFile(
        { filePath: 'foo/bar.ts', content: 'export const x = 1;' },
        { root }
    );
    expect(fs.existsSync(full)).toBe(true);
    expect(fs.readFileSync(full, 'utf-8')).toBe('export const x = 1;');
});
