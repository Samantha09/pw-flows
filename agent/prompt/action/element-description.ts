import type { IndexedElement } from '../../utils/page-view';

/** 转义字符串中的反斜杠与双引号，便于嵌入 JSON/属性值。 */
export function escapeDoubleQuotes(text: string): string {
    return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** 将编号元素转换为 LLM 可读的文本描述。 */
export function elementDescription(el: IndexedElement): string {
    const parts = [
        `[${el.index}]`,
        el.tag,
        el.role ? `role=${el.role}` : undefined,
        el.type ? `type=${el.type}` : undefined,
        el.text ? `text="${escapeDoubleQuotes(el.text)}"` : undefined,
        el.ariaLabel ? `aria-label="${escapeDoubleQuotes(el.ariaLabel)}"` : undefined,
        el.placeholder ? `placeholder="${escapeDoubleQuotes(el.placeholder)}"` : undefined,
        el.selector ? `selector="${escapeDoubleQuotes(el.selector)}"` : undefined,
    ].filter(Boolean);
    return parts.join(' ');
}
