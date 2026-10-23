/**
 * Markdown 渲染组件（createElement 风格，原因见 app.ts 头注）。
 * 解析与渲染分离：markdown-parse.ts 出块结构，这里只做 ink 组件映射。
 */
import React, { useMemo } from 'react';
import { Box, Text } from 'ink';
import type { MdBlock, MdInline } from './markdown-parse.js';
import { parseMarkdown } from './markdown-parse.js';

const h = React.createElement;

function inlineChildren(segments: MdInline[]): React.ReactNode[] {
    return segments.map((seg, i) => {
        if (seg.kind === 'bold') return h(Text, { key: i, bold: true }, seg.text);
        if (seg.kind === 'code') return h(Text, { key: i, color: 'yellow' }, seg.text);
        return seg.text;
    });
}

function renderBlock(block: MdBlock, key: number): React.JSX.Element {
    switch (block.kind) {
        case 'heading': {
            const color = block.level === 1 ? 'cyan' : block.level === 2 ? 'cyan' : 'blue';
            return h(Text, { key, bold: true, color }, `${'#'.repeat(block.level)} ${block.text}`);
        }
        case 'code': {
            const lines = block.text.split('\n').map((l, i) => h(Text, { key: i, color: 'green' }, `  ${l}`));
            return h(Box, { key, flexDirection: 'column' }, lines);
        }
        case 'list':
            return h(
                Box,
                { key, flexDirection: 'column' },
                block.items.map((item, i) => h(Text, { key: i }, '  • ', ...inlineChildren(item)))
            );
        case 'hr':
            return h(Text, { key, dimColor: true }, '─'.repeat(40));
        default:
            return h(Text, { key }, ...inlineChildren(block.segments));
    }
}

export interface MarkdownProps {
    text: string;
}

export function Markdown({ text }: MarkdownProps): React.JSX.Element {
    // 解析结果按 text 记忆：流式渲染中父组件高频重渲染，避免对同文本反复解析（评审 finding I5）
    const blocks = useMemo(() => parseMarkdown(text), [text]);
    return h(Box, { flexDirection: 'column' }, ...blocks.map(renderBlock));
}
