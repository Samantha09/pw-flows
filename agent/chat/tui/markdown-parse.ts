/**
 * 轻量 Markdown 解析层（纯函数，与 ink 解耦，便于单测）。
 * 行级状态机：围栏代码块 > ATX 标题 > 无序列表 > 分隔线 > 段落（空行分块）。
 * 内联只支持 **粗体** 与 `行内代码`；其余一律纯文本（v1 范围，见 spec 非目标）。
 */
export type MdBlock =
    | { kind: 'heading'; level: 1 | 2 | 3; text: string }
    | { kind: 'code'; lang: string; text: string }
    | { kind: 'list'; items: MdInline[][] }
    | { kind: 'hr' }
    | { kind: 'paragraph'; segments: MdInline[] };

export type MdInline = { kind: 'text' | 'bold' | 'code'; text: string };

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const LIST_RE = /^[-*]\s+(.*)$/;
const HR_RE = /^(-{3,}|\*{3,})$/;
const FENCE_RE = /^```(.*)$/;

/** 解析内联：**粗体**、`行内代码`，其余纯文本。 */
export function parseInline(src: string): MdInline[] {
    const segments: MdInline[] = [];
    const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
    let last = 0;
    for (const m of src.matchAll(re)) {
        const idx = m.index ?? 0;
        if (idx > last) segments.push({ kind: 'text', text: src.slice(last, idx) });
        const token = m[0];
        if (token.startsWith('**')) {
            segments.push({ kind: 'bold', text: token.slice(2, -2) });
        } else {
            segments.push({ kind: 'code', text: token.slice(1, -1) });
        }
        last = idx + token.length;
    }
    if (last < src.length) segments.push({ kind: 'text', text: src.slice(last) });
    return segments;
}

/** 块级解析：逐行扫描，围栏代码块优先切换状态。 */
export function parseMarkdown(src: string): MdBlock[] {
    const blocks: MdBlock[] = [];
    const lines = src.split('\n');
    let paragraph: string[] = [];
    let listItems: MdInline[][] = [];
    let code: { lang: string; lines: string[] } | null = null;

    const flushParagraph = (): void => {
        if (paragraph.length > 0) {
            blocks.push({ kind: 'paragraph', segments: parseInline(paragraph.join('\n')) });
            paragraph = [];
        }
    };
    const flushList = (): void => {
        if (listItems.length > 0) {
            blocks.push({ kind: 'list', items: listItems });
            listItems = [];
        }
    };

    for (const raw of lines) {
        const line = raw.replace(/\r$/, '');

        if (code) {
            const closing = FENCE_RE.exec(line);
            if (closing) {
                blocks.push({ kind: 'code', lang: code.lang, text: code.lines.join('\n') });
                code = null;
            } else {
                code.lines.push(line);
            }
            continue;
        }

        const fence = FENCE_RE.exec(line);
        if (fence) {
            flushParagraph();
            flushList();
            code = { lang: fence[1].trim(), lines: [] };
            continue;
        }

        if (line.trim() === '') {
            flushParagraph();
            flushList();
            continue;
        }

        const heading = HEADING_RE.exec(line);
        if (heading) {
            flushParagraph();
            flushList();
            const level = Math.min(3, heading[1].length) as 1 | 2 | 3;
            const text = heading[2].replace(/\s+#+$/, '');
            blocks.push({ kind: 'heading', level, text });
            continue;
        }

        if (HR_RE.test(line.trim())) {
            flushParagraph();
            flushList();
            blocks.push({ kind: 'hr' });
            continue;
        }

        const item = LIST_RE.exec(line);
        if (item) {
            flushParagraph();
            listItems.push(parseInline(item[1]));
            continue;
        }

        flushList();
        paragraph.push(line);
    }

    if (code) {
        // 未闭合围栏：按原文收尾，不丢内容
        blocks.push({ kind: 'code', lang: code.lang, text: code.lines.join('\n') });
    }
    flushParagraph();
    flushList();
    return blocks;
}
