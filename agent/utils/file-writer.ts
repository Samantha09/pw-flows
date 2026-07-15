import * as fs from 'fs';
import * as path from 'path';
import type { GeneratedFile } from '../state';

export function writeGeneratedFile(file: GeneratedFile, options?: { root?: string }) {
    const fullPath = path.resolve(options?.root ?? process.cwd(), file.filePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, file.content, 'utf-8');
    return fullPath;
}
