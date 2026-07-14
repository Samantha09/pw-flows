/**
 * 自定义报告 Reporter：采集运行数据 → reporting/output/report-data.json + index.html。
 * 采集：环境信息、路线分组（由 spec 路径推导）、test.step 步骤树（含耗时）、
 * stdout 中的审计命中记录行、截图/录屏附件（复制到 output/assets/）。
 * 渲染：render.ts（单文件 HTML，离线可开）。
 */
import type {
    Reporter,
    FullConfig,
    Suite,
    TestCase,
    TestResult,
    TestStep,
    FullResult,
} from '@playwright/test/reporter';
import * as fs from 'fs';
import * as path from 'path';
import type { ReportData, ReportStep, ReportTest, ReportAttachment } from './types';
import { renderHtml } from './render';

/** 路径段 → 中文分组名（未命中时用路径段原名） */
const GROUP_NAMES: Record<string, string> = {
    main: '主路线',
    'main-cleanup': '主路线收尾',
    'pre-test': '测试前准备',
    'access-control': '访问控制',
    'traffic-trigger': '流量触发',
    'basic-protection': '基础防护',
    'clean-all': '全量清理',
    modules: '模块用例',
};

/** 命中记录行特征：路线里 console.log 的命中日志 */
const HIT_PATTERN = /命中|命中记录/;

function groupOf(relFile: string): string {
    const segs = relFile.split(/[\\/]/);
    // recordings/routes/<group>/... 或 tests/...
    const routesIdx = segs.indexOf('routes');
    if (routesIdx >= 0 && segs[routesIdx + 1]) {
        const seg = segs[routesIdx + 1];
        // traffic-trigger 下还有一层子目录（如 basic-protection）
        const sub = seg === 'traffic-trigger' && segs[routesIdx + 2] ? ` / ${GROUP_NAMES[segs[routesIdx + 2]] || segs[routesIdx + 2]}` : '';
        return (GROUP_NAMES[seg] || seg) + sub;
    }
    if (segs.includes('tests')) return '主套件';
    return GROUP_NAMES[segs[0]] || segs[0];
}

class ReportingReporter implements Reporter {
    private config!: FullConfig;
    private startTime = 0;
    private tests = new Map<string, ReportTest>();
    /** step 对象 → 开始时间（onStepEnd 算耗时） */
    private stepStarts = new Map<TestStep, number>();
    /** testId → 当前已构建的步骤树节点栈对应关系：step 对象 → ReportStep */
    private stepNodes = new Map<TestStep, ReportStep>();
    /** testId → stdout 缓冲 */
    private stdoutBuf = new Map<string, string>();
    private outDir: string;
    private assetsDir: string;

    constructor(options: { outputDir?: string } = {}) {
        this.outDir = path.resolve(process.cwd(), options.outputDir || 'reporting/output');
        this.assetsDir = path.join(this.outDir, 'assets');
    }

    onBegin(config: FullConfig, _suite: Suite) {
        this.config = config;
        this.startTime = Date.now();
        this.tests.clear();
        this.stepStarts.clear();
        this.stepNodes.clear();
        this.stdoutBuf.clear();
    }

    onTestBegin(test: TestCase) {
        const relFile = path.relative(process.cwd(), test.location.file);
        this.tests.set(test.id, {
            id: test.id,
            file: relFile,
            group: groupOf(relFile),
            title: test.title,
            status: 'passed',
            duration: 0,
            steps: [],
            hits: [],
            errors: [],
            attachments: [],
        });
        this.stdoutBuf.set(test.id, '');
    }

    onStepBegin(test: TestCase, _result: TestResult, step: TestStep) {
        if (step.category !== 'test.step') return;
        this.stepStarts.set(step, Date.now());
        const node: ReportStep = { title: step.title, duration: 0, status: 'passed', steps: [] };
        this.stepNodes.set(step, node);
        const parentNode = step.parent ? this.stepNodes.get(step.parent) : undefined;
        const rt = this.tests.get(test.id);
        if (parentNode) parentNode.steps.push(node);
        else if (rt) rt.steps.push(node);
    }

    onStepEnd(_test: TestCase, _result: TestResult, step: TestStep) {
        const start = this.stepStarts.get(step);
        const node = this.stepNodes.get(step);
        if (!start || !node) return;
        node.duration = Date.now() - start;
        if (step.error) {
            node.status = 'failed';
            node.error = step.error.message;
        }
    }

    onStdOut(chunk: string | Buffer, test?: TestCase) {
        if (!test) return;
        const prev = this.stdoutBuf.get(test.id) || '';
        this.stdoutBuf.set(test.id, prev + chunk.toString());
    }

    onTestEnd(test: TestCase, result: TestResult) {
        // skip 的用例可能没触发 onTestBegin，这里兜底建档
        if (!this.tests.has(test.id)) this.onTestBegin(test);
        const rt = this.tests.get(test.id)!;
        rt.status = result.status as ReportTest['status'];
        rt.duration = result.duration;
        rt.errors = result.errors.map((e) => e.message || String(e));

        // 命中记录：按行解析 stdout
        const out = this.stdoutBuf.get(test.id) || '';
        rt.hits = out
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l && HIT_PATTERN.test(l));

        // 附件：复制到 assets/
        fs.mkdirSync(this.assetsDir, { recursive: true });
        for (const a of result.attachments) {
            if (!a.path) continue;
            const ext = path.extname(a.path) || '';
            const dest = `${test.id}-${a.name}${ext}`;
            try {
                fs.copyFileSync(a.path, path.join(this.assetsDir, dest));
                const att: ReportAttachment = {
                    name: a.name,
                    contentType: a.contentType,
                    path: `assets/${dest}`,
                };
                rt.attachments.push(att);
            } catch {
                /* 附件已随 preserveOutput=never 清理，忽略 */
            }
        }

        // 清理 step 级缓存，避免跨用例串
        this.stdoutBuf.delete(test.id);
    }

    async onEnd(_result: FullResult) {
        const end = Date.now();
        const tests = [...this.tests.values()];
        const passed = tests.filter((t) => t.status === 'passed').length;
        const failed = tests.filter((t) => t.status === 'failed' || t.status === 'timedOut').length;
        const skipped = tests.filter((t) => t.status === 'skipped').length;
        const data: ReportData = {
            env: {
                baseURL: String(this.config.projects[0]?.use?.baseURL || process.env.BASE_URL || ''),
                runId: process.env.RUN_ID,
                project: this.config.projects[0]?.name || '',
                workers: this.config.workers,
                startTime: new Date(this.startTime).toLocaleString('zh-CN', { hour12: false }),
                endTime: new Date(end).toLocaleString('zh-CN', { hour12: false }),
                duration: end - this.startTime,
            },
            stats: {
                total: tests.length,
                passed,
                failed,
                skipped,
                passRate: tests.length ? Math.round((passed / tests.length) * 100) : 0,
            },
            tests,
        };
        fs.mkdirSync(this.outDir, { recursive: true });
        fs.writeFileSync(path.join(this.outDir, 'report-data.json'), JSON.stringify(data, null, 2));
        fs.writeFileSync(path.join(this.outDir, 'index.html'), renderHtml(data));
        console.log(`\n[reporting] 报告已生成：${path.join(this.outDir, 'index.html')}`);
    }

}

export default ReportingReporter;
