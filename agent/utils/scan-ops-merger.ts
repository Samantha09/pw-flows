import * as ts from 'typescript';
import type { ScanOpsFunction, ScanOpsPageLocator, ScanOpsResult } from './scan-ops.types';

/**
 * 将 scan-ops 识别结果保守合并到现有 .page.ts 中。
 * 保留类名、构造函数、navigateViaMenu 等所有已有方法，只补充/替换定位器 getter。
 */
export function mergePageEntity(existingPageTs: string, result: ScanOpsResult, className: string): string {
    const sourceFile = ts.createSourceFile(
        'existing.page.ts',
        existingPageTs,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS
    );

    let originalClassDecl: ts.ClassDeclaration | undefined;
    for (const stmt of sourceFile.statements) {
        if (ts.isClassDeclaration(stmt) && stmt.name?.text === className) {
            originalClassDecl = stmt;
            break;
        }
    }

    if (!originalClassDecl) {
        return existingPageTs;
    }

    const existingMembers = [...originalClassDecl.members];
    const constructorIndex = existingMembers.findIndex((member) => ts.isConstructorDeclaration(member));

    // 记录已有 getter 的位置，避免同一轮合并中重复插入
    const getterIndexByName = new Map<string, number>();
    for (let i = 0; i < existingMembers.length; i++) {
        const member = existingMembers[i];
        if (ts.isGetAccessor(member) && ts.isIdentifier(member.name)) {
            getterIndexByName.set(member.name.text, i);
        }
    }

    for (const locator of result.pageLocators) {
        const existingIndex = getterIndexByName.get(locator.name);
        if (existingIndex !== undefined) {
            const existingGetter = existingMembers[existingIndex] as ts.GetAccessorDeclaration;
            existingMembers[existingIndex] = updateLocatorGetter(existingGetter, locator);
        } else {
            const insertIndex = constructorIndex >= 0 ? constructorIndex + 1 : 0;
            const newGetter = createLocatorGetter(locator);
            existingMembers.splice(insertIndex, 0, newGetter);

            // 更新后续 getter 的索引映射
            for (const [name, idx] of getterIndexByName.entries()) {
                if (idx >= insertIndex) {
                    getterIndexByName.set(name, idx + 1);
                }
            }
            getterIndexByName.set(locator.name, insertIndex);
        }
    }

    const newClassDecl = ts.factory.updateClassDeclaration(
        originalClassDecl,
        originalClassDecl.modifiers,
        originalClassDecl.name,
        originalClassDecl.typeParameters,
        originalClassDecl.heritageClauses,
        existingMembers
    );

    const newSourceFile = ts.factory.updateSourceFile(
        sourceFile,
        sourceFile.statements.map((stmt) => (stmt === originalClassDecl ? newClassDecl : stmt))
    );

    return printSourceFile(newSourceFile);
}

/**
 * 将 scan-ops 识别结果保守合并到现有 .ops.ts 中。
 * 只替换占位函数，不删除已有函数，可新增函数。
 */
export function mergeOps(existingOpsTs: string, result: ScanOpsResult, className: string): string {
    const sourceFile = ts.createSourceFile(
        'existing.ops.ts',
        existingOpsTs,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS
    );

    // 收集已有导出 async 函数
    const existingFunctions = new Map<string, ts.FunctionDeclaration>();
    for (const stmt of sourceFile.statements) {
        if (ts.isFunctionDeclaration(stmt) && stmt.name && isExportedFunction(stmt) && isAsyncFunction(stmt)) {
            existingFunctions.set(stmt.name.text, stmt);
        }
    }

    const replacements: Array<{ start: number; end: number; text: string }> = [];
    const functionsToAdd: ScanOpsFunction[] = [];
    const matchedFunctionNames = new Set<string>();

    for (const fn of result.opsFunctions) {
        const existing = existingFunctions.get(fn.name);
        if (existing) {
            matchedFunctionNames.add(fn.name);
            if (isPlaceholderFunction(existing) && existing.body) {
                replacements.push({
                    start: existing.body.getStart(sourceFile),
                    end: existing.body.getEnd(),
                    text: generateBodyBlock(fn.body),
                });
            }
            // 非占位函数跳过，不覆盖
        } else {
            functionsToAdd.push(fn);
        }
    }

    // 清理本轮未匹配到的占位函数
    const removals: Array<{ start: number; end: number }> = [];
    for (const [name, func] of existingFunctions.entries()) {
        if (!matchedFunctionNames.has(name) && isPlaceholderFunction(func)) {
            removals.push({ start: func.getFullStart(), end: func.getEnd() });
        }
    }

    // 从后往前替换/删除，避免索引偏移
    const allRanges = [
        ...replacements.map((r) => ({ start: r.start, end: r.end, text: r.text })),
        ...removals.map((r) => ({ start: r.start, end: r.end, text: '' })),
    ].sort((a, b) => b.start - a.start);

    let content = existingOpsTs;
    for (const range of allRanges) {
        content = content.slice(0, range.start) + range.text + content.slice(range.end);
    }

    for (const fn of functionsToAdd) {
        content += `\n\n${createOpsFunction(fn)}`;
    }

    return content;
}

/** 创建定位器 getter（新增时使用）。 */
function createLocatorGetter(locator: ScanOpsPageLocator): ts.GetAccessorDeclaration {
    return ts.factory.createGetAccessorDeclaration(
        undefined,
        locator.name,
        [],
        ts.factory.createTypeReferenceNode('Locator'),
        ts.factory.createBlock([ts.factory.createReturnStatement(createLocatorExpression(locator.selector, locator.name))], true)
    );
}

/** 更新已有 getter 的实现，保留修饰符、注释和类型注解。 */
function updateLocatorGetter(getter: ts.GetAccessorDeclaration, locator: ScanOpsPageLocator): ts.GetAccessorDeclaration {
    return ts.factory.updateGetAccessorDeclaration(
        getter,
        getter.modifiers,
        getter.name,
        getter.parameters,
        getter.type,
        ts.factory.createBlock([ts.factory.createReturnStatement(createLocatorExpression(locator.selector, locator.name))], true)
    );
}

/** 集合类 getter 名称后缀：这类定位器匹配多个元素，不追加 .first()。 */
const COLLECTION_GETTER_SUFFIX = /(Rows|Items|List|Options|Links|Buttons)$/;

/** 构造 this.page.locator('selector')[.first()] 表达式；集合类 getter 不追加 .first()。 */
function createLocatorExpression(selector: string, locatorName?: string): ts.CallExpression {
    const baseLocator = ts.factory.createCallExpression(
        ts.factory.createPropertyAccessExpression(
            ts.factory.createPropertyAccessExpression(ts.factory.createThis(), 'page'),
            'locator'
        ),
        undefined,
        [ts.factory.createStringLiteral(selector)]
    );
    if (locatorName && COLLECTION_GETTER_SUFFIX.test(locatorName)) {
        return baseLocator;
    }
    return ts.factory.createCallExpression(
        ts.factory.createPropertyAccessExpression(baseLocator, 'first'),
        undefined,
        []
    );
}

/** 生成函数体代码字符串（含大括号），在同一临时 SourceFile 上打印以保留正则/模板字面量。 */
function generateBodyBlock(body: string): string {
    const tmpSource = ts.createSourceFile(
        'tmp.ts',
        `function _() {\n${body}\n}`,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS
    );
    const func = tmpSource.statements[0];
    if (!ts.isFunctionDeclaration(func) || !func.body) {
        return `{\n${body}\n}`;
    }
    const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });
    return printer.printNode(ts.EmitHint.Unspecified, func.body, tmpSource);
}

/** 创建新的导出 async ops 函数并返回代码字符串。 */
function createOpsFunction(fn: ScanOpsFunction): string {
    const funcText = `export async function ${fn.name}(${fn.parameters}): Promise<void> {\n${fn.body}\n}`;
    const tmpSource = ts.createSourceFile('tmp.ts', funcText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const func = tmpSource.statements[0];
    if (!ts.isFunctionDeclaration(func)) {
        return funcText;
    }
    const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });
    return printer.printNode(ts.EmitHint.Unspecified, func, tmpSource);
}

/** 判断函数声明是否带 export 修饰符。 */
function isExportedFunction(func: ts.FunctionDeclaration): boolean {
    return func.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

/** 判断函数声明是否带 async 修饰符。 */
function isAsyncFunction(func: ts.FunctionDeclaration): boolean {
    return func.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
}

/** 判断函数体是否为占位实现。 */
function isPlaceholderFunction(func: ts.FunctionDeclaration): boolean {
    if (!func.body) {
        return true;
    }

    const statements = [...func.body.statements];
    if (statements.length === 0) {
        return true;
    }

    // 只包含 console.log 调用
    if (statements.every((stmt) => isConsoleLogStatement(stmt))) {
        return true;
    }

    // 只包含占位 throw
    if (statements.every((stmt) => isPlaceholderThrowStatement(stmt))) {
        return true;
    }

    // 没有任何实际执行语句
    return !hasActualExecution(func.body);
}

/** 判断语句是否为 console.log 调用。 */
function isConsoleLogStatement(stmt: ts.Statement): boolean {
    return ts.isExpressionStatement(stmt) && isConsoleCall(stmt.expression);
}

/** 判断表达式调用是否来自 console 对象。 */
function isConsoleCall(node: ts.Node): boolean {
    if (!ts.isCallExpression(node)) {
        return false;
    }
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee)) {
        return ts.isIdentifier(callee.expression) && callee.expression.text === 'console';
    }
    return ts.isIdentifier(callee) && callee.text === 'console';
}

/** 判断语句是否为占位 throw（Not implemented / 待实现）。 */
function isPlaceholderThrowStatement(stmt: ts.Statement): boolean {
    if (!ts.isThrowStatement(stmt)) {
        return false;
    }
    const expr = stmt.expression;
    if (!ts.isNewExpression(expr)) {
        return false;
    }
    const ctor = expr.expression;
    if (!ts.isIdentifier(ctor) || ctor.text !== 'Error') {
        return false;
    }
    const firstArg = expr.arguments?.[0];
    if (!firstArg || !ts.isStringLiteral(firstArg)) {
        return false;
    }
    return firstArg.text === 'Not implemented' || firstArg.text === '待实现';
}

/** 判断节点及其子节点中是否包含实际执行语句。 */
function hasActualExecution(node: ts.Node): boolean {
    let found = false;

    function visit(current: ts.Node) {
        if (found) {
            return;
        }

        // await 表达式
        if (ts.isAwaitExpression(current)) {
            found = true;
            return;
        }

        // return 语句
        if (ts.isReturnStatement(current)) {
            found = true;
            return;
        }

        // throw 语句（除占位 throw 已在顶层判断外，其它 throw 视为实际执行）
        if (ts.isThrowStatement(current)) {
            found = true;
            return;
        }

        // 赋值表达式：= += -= 等
        if (ts.isBinaryExpression(current)) {
            const op = current.operatorToken.kind;
            if (
                op === ts.SyntaxKind.EqualsToken ||
                op === ts.SyntaxKind.PlusEqualsToken ||
                op === ts.SyntaxKind.MinusEqualsToken ||
                op === ts.SyntaxKind.AsteriskEqualsToken ||
                op === ts.SyntaxKind.SlashEqualsToken ||
                op === ts.SyntaxKind.PercentEqualsToken ||
                op === ts.SyntaxKind.AsteriskAsteriskEqualsToken ||
                op === ts.SyntaxKind.LessThanLessThanEqualsToken ||
                op === ts.SyntaxKind.GreaterThanGreaterThanEqualsToken ||
                op === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken ||
                op === ts.SyntaxKind.AmpersandEqualsToken ||
                op === ts.SyntaxKind.BarEqualsToken ||
                op === ts.SyntaxKind.CaretEqualsToken
            ) {
                found = true;
                return;
            }
        }

        // 变量声明并初始化
        if (ts.isVariableDeclaration(current) && current.initializer) {
            found = true;
            return;
        }

        // ++ -- 自增自减
        if (ts.isPrefixUnaryExpression(current) || ts.isPostfixUnaryExpression(current)) {
            const op = current.operator;
            if (op === ts.SyntaxKind.PlusPlusToken || op === ts.SyntaxKind.MinusMinusToken) {
                found = true;
                return;
            }
        }

        // 非 console 的方法调用
        if (ts.isCallExpression(current) && !isConsoleCall(current)) {
            found = true;
            return;
        }

        ts.forEachChild(current, visit);
    }

    visit(node);
    return found;
}

/** 打印 SourceFile 为代码字符串。 */
function printSourceFile(sourceFile: ts.SourceFile): string {
    const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });
    return printer.printFile(sourceFile);
}
