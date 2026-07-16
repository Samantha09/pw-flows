/**
 * 把 GeneratedFile 写入磁盘，支持自定义输出根目录。
 * 自动创建父目录。
 */
import * as fs from 'fs';
import * as path from 'path';
import type { GeneratedFile } from '../state';

export function writeGeneratedFile(file: GeneratedFile, options?: { root?: string }) {
    const fullPath = path.resolve(options?.root ?? process.cwd(), file.filePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, file.content, 'utf-8');
    return fullPath;
}
