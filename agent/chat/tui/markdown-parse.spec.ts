import { test, expect } from '@playwright/test';
import { parseMarkdown, parseInline } from './markdown-parse.js';

test('ATX 标题：1-3 级归一，6 级截断到 3，尾部 # 剥离', () => {
    const blocks = parseMarkdown('# 一级\n## 二级\n###### 六级\n### 带尾注 ###');
    expect(blocks).toEqual([
        { kind: 'heading', level: 1, text: '一级' },
        { kind: 'heading', level: 2, text: '二级' },
        { kind: 'heading', level: 3, text: '六级' },
        { kind: 'heading', level: 3, text: '带尾注' },
    ]);
});

test('围栏代码块：收集到闭合并记录语言；未闭合不丢内容', () => {
    const blocks = parseMarkdown('```ts\nconst a = 1;\n```');
    expect(blocks).toEqual([{ kind: 'code', lang: 'ts', text: 'const a = 1;' }]);

    const unclosed = parseMarkdown('```\n残缺的');
    expect(unclosed).toEqual([{ kind: 'code', lang: '', text: '残缺的' }]);
});

test('无序列表连续行聚合为一个块，项内解析内联', () => {
    const blocks = parseMarkdown('- 第一项\n- 第二项 **重点**\n\n段落');
    expect(blocks[0]).toEqual({
        kind: 'list',
        items: [
            [{ kind: 'text', text: '第一项' }],
            [
                { kind: 'text', text: '第二项 ' },
                { kind: 'bold', text: '重点' },
            ],
        ],
    });
    expect(blocks[1].kind).toBe('paragraph');
});

test('分隔线与段落分块', () => {
    const blocks = parseMarkdown('第一段\n\n---\n\n第二段');
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'hr', 'paragraph']);
});

test('内联解析：**粗体** 与 `行内代码`，其余纯文本', () => {
    expect(parseInline('普通 **加粗** 尾')).toEqual([
        { kind: 'text', text: '普通 ' },
        { kind: 'bold', text: '加粗' },
        { kind: 'text', text: ' 尾' },
    ]);
    expect(parseInline('`code` 尾')).toEqual([
        { kind: 'code', text: 'code' },
        { kind: 'text', text: ' 尾' },
    ]);
});

test('混合文档：标题+列表+代码+段落', () => {
    const blocks = parseMarkdown('## 计划\n\n- 步骤一\n- 步骤二\n\n```json\n{"a":1}\n```\n\n结论 **成立**');
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'list', 'code', 'paragraph']);
});
