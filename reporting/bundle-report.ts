/** 把已有报告中的外部资源（图片/视频附件）内嵌为 base64 data URL，
 *  生成一个完全自包含的 HTML 文件，方便作为单附件上传/PPT 插入。
 *
 *  用法：npx tsx reporting/bundle-report.ts [source-json]
 *  默认源：reporting/output/report-data-by-step.json
 *  输出：reporting/output/index-bundled.html
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ReportAttachment, ReportData, ReportTest } from './types';
import { renderHtml } from './render';

const OUT_DIR = path.resolve(process.cwd(), 'reporting/output');
const DEFAULT_SOURCE = path.join(OUT_DIR, 'report-data-by-step.json');
const OUTPUT_HTML = path.join(OUT_DIR, 'index-bundled.html');

const MIME_TYPES: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
};

function mimeOf(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    return MIME_TYPES[ext] || 'application/octet-stream';
}

function inlineAttachment(att: ReportAttachment): ReportAttachment {
    if (!att.path) return att;
    // 已经是 data URL 或远程 URL 则跳过
    if (att.path.startsWith('data:') || att.path.startsWith('http')) return att;

    const filePath = path.resolve(OUT_DIR, att.path);
    if (!fs.existsSync(filePath)) {
        console.warn(`[bundle] 附件文件不存在，跳过内嵌：${filePath}`);
        return att;
    }

    const data = fs.readFileSync(filePath);
    const mime = mimeOf(filePath);
    const base64 = data.toString('base64');
    return { ...att, path: `data:${mime};base64,${base64}` };
}

function bundle() {
    const sourceFile = process.argv[2] ? path.resolve(process.cwd(), process.argv[2]) : DEFAULT_SOURCE;
    if (!fs.existsSync(sourceFile)) {
        console.error(`[bundle] 未找到源报告数据：${sourceFile}`);
        process.exit(1);
    }

    const raw = fs.readFileSync(sourceFile, 'utf-8');
    const data: ReportData = JSON.parse(raw);

    const bundledTests: ReportTest[] = data.tests.map((t) => ({
        ...t,
        attachments: t.attachments.map(inlineAttachment),
    }));

    const bundledData: ReportData = { ...data, tests: bundledTests };
    fs.writeFileSync(OUTPUT_HTML, renderHtml(bundledData));

    const originalSize = fs.statSync(sourceFile).size;
    const htmlSize = fs.statSync(OUTPUT_HTML).size;
    console.log(`[bundle] 已生成自包含报告：${OUTPUT_HTML}`);
    console.log(`[bundle] 源数据 ${originalSize} bytes → HTML ${htmlSize} bytes`);
    console.log(`[bundle] 可直接作为单个文件上传/PPT 附件使用`);
}

bundle();
