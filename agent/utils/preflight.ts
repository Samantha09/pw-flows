/**
 * 生成物预检：只做「语法 + 相对导入可解析」两类 cheap 检查（不跑真编译，快且确定）。
 * 只报告不修复——修复由 Debugger + RouteCoder 重生成完成。
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import type { GeneratedFile, TestFailure } from '../state';

export interface PreflightResult {
    ok: boolean;
    failures: TestFailure[];
}

/** 收集源码中的相对导入说明符（from '...' / require('...')，仅以 . 开头者）。 */
function collectRelativeImports(source: string): string[] {
    const results: string[] = [];
    const regex = /(?:from\s+|require\(\s*)['"](\.[^'"]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(source)) !== null) {
        results.push(m[1]);
    }
    return results;
}

/** 把相对说明符解析到磁盘（支持 .ts/.tsx/index.ts/index.tsx）。 */
function isResolvable(spec: string, fromDir: string, root: string): boolean {
    const base = path.resolve(root, fromDir, spec);
    const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        path.join(base, 'index.ts'),
        path.join(base, 'index.tsx'),
    ];
    return candidates.some((c) => fs.existsSync(c) && fs.statSync(c).isFile());
}

function lineAt(source: string, pos?: number): number {
    if (pos === undefined) return 0;
    return source.slice(0, pos).split('\n').length;
}

export function preflightGeneratedFiles(
    files: GeneratedFile[],
    opts: { root: string; tsconfigPath?: string }
): PreflightResult {
    const failures: TestFailure[] = [];
    for (const file of files) {
        // 1. 语法诊断（transpileModule 只做句法层面的编译，不做类型检查）
        const out = ts.transpileModule(file.content, {
            reportDiagnostics: true,
            compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.Node16 },
        });
        for (const d of out.diagnostics ?? []) {
            failures.push({
                title: '语法错误',
                message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
                location: `${file.filePath}:${lineAt(file.content, d.start)}`,
            });
        }

        // 2. 相对导入解析
        const fromDir = path.posix.dirname(file.filePath);
        for (const spec of collectRelativeImports(file.content)) {
            if (!isResolvable(spec, fromDir, opts.root)) {
                failures.push({
                    title: '模块无法解析',
                    message: `${file.filePath} -> ${spec}`,
                });
            }
        }
    }
    return { ok: failures.length === 0, failures };
}
