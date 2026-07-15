/** 从已有 report-data.json 重新生成报告，把主路线（main.spec.ts）的每个一级
 *  test.step 拆分为独立统计项，无需重新跑用例。
 *
 *  用法：npx tsx reporting/regenerate-from-steps.ts
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ReportData, ReportTest, ReportStep } from './types';
import { renderHtml } from './render';

const OUT_DIR = path.resolve(process.cwd(), 'reporting/output');
const DATA_FILE = path.join(OUT_DIR, 'report-data.json');
const DATA_BY_STEP_FILE = path.join(OUT_DIR, 'report-data-by-step.json');
const HTML_FILE = path.join(OUT_DIR, 'index.html');

/** 主路线子步骤标题 → 中文分组名 */
function groupFromStepTitle(title: string): string {
    if (title.includes('流量触发')) return '流量触发';
    if (title.includes('访问控制')) return '访问控制';
    if (title.includes('测试前准备')) return '测试前准备';
    if (title.includes('黑名单')) return '黑名单';
    if (title.includes('数据脱敏')) return '数据脱敏';
    if (title.includes('基础防护')) return '基础防护';
    if (title.includes('登录')) return '登录';
    return '主路线';
}

/** 收集步骤及其子步骤的命中记录 */
function collectHits(step: ReportStep): string[] {
    const hits: string[] = [...(step.hits || [])];
    step.steps.forEach((s) => hits.push(...collectHits(s)));
    return hits;
}

/** 扁平化步骤树，只取失败步骤的 error 提示 */
function collectErrors(step: ReportStep): string[] {
    const errors: string[] = [];
    if (step.error) errors.push(step.error);
    step.steps.forEach((s) => errors.push(...collectErrors(s)));
    return errors;
}

/** 把单个主路线 test 拆成多个以子路线为单位的 test */
function splitMainRoute(test: ReportTest): ReportTest[] {
    if (!test.file.endsWith('maf/routes/main.spec.ts') && !test.file.endsWith('\\maf\\routes\\main.spec.ts')) {
        return [test];
    }
    if (!test.steps.length) return [test];

    return test.steps.map((step, idx) => {
        const id = `${test.id}-step-${idx}`;
        return {
            id,
            file: test.file,
            group: groupFromStepTitle(step.title),
            title: step.title,
            status: step.status,
            duration: step.duration,
            steps: step.steps,
            hits: collectHits(step),
            errors: collectErrors(step),
            attachments: test.attachments.map((a) => ({ ...a })),
        };
    });
}

function regenerate() {
    if (!fs.existsSync(DATA_FILE)) {
        console.error(`未找到 ${DATA_FILE}，请先运行测试生成报告数据。`);
        process.exit(1);
    }

    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    const data: ReportData = JSON.parse(raw);

    const newTests = data.tests.flatMap(splitMainRoute);
    const passed = newTests.filter((t) => t.status === 'passed').length;
    const failed = newTests.filter((t) => t.status === 'failed' || t.status === 'timedOut').length;
    const skipped = newTests.filter((t) => t.status === 'skipped').length;

    const newData: ReportData = {
        ...data,
        stats: {
            total: newTests.length,
            passed,
            failed,
            skipped,
            passRate: newTests.length ? Math.round((passed / newTests.length) * 100) : 0,
        },
        tests: newTests,
    };

    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(DATA_BY_STEP_FILE, JSON.stringify(newData, null, 2));
    fs.writeFileSync(HTML_FILE, renderHtml(newData));

    console.log(`[regenerate] 已按子路线拆分：共 ${newTests.length} 个统计项`);
    console.log(`[regenerate] 通过 ${passed} / 失败 ${failed} / 跳过 ${skipped}`);
    console.log(`[regenerate] 报告：${HTML_FILE}`);
}

regenerate();
