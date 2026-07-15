/** 报告数据结构：reporter 采集 → render 渲染，共用此类型。 */

export interface ReportStep {
    title: string;
    duration: number;
    /** 步骤开始时间戳（ms，用于命中记录归属） */
    startTime: number;
    /** 步骤结束时间戳（ms） */
    endTime: number;
    status: 'passed' | 'failed' | 'skipped';
    error?: string;
    /** 该步骤执行期间 stdout 中解析出的审计命中记录 */
    hits: string[];
    steps: ReportStep[];
}

export interface ReportAttachment {
    name: string;
    contentType: string;
    /** 相对 output/index.html 的路径（assets/xxx） */
    path: string;
}

export interface ReportTest {
    id: string;
    /** spec 文件相对路径，用于分组 */
    file: string;
    /** 模块分组名（由 file 推导，如 routes/access-control → 访问控制） */
    group: string;
    title: string;
    status: 'passed' | 'failed' | 'skipped' | 'timedOut' | 'interrupted';
    duration: number;
    steps: ReportStep[];
    /** stdout 中解析出的审计命中记录行 */
    hits: string[];
    errors: string[];
    attachments: ReportAttachment[];
}

export interface ReportData {
    env: {
        baseURL: string;
        runId?: string;
        project: string;
        workers: number;
        startTime: string;
        endTime: string;
        duration: number;
    };
    stats: {
        total: number;
        passed: number;
        failed: number;
        skipped: number;
        passRate: number;
    };
    tests: ReportTest[];
}
