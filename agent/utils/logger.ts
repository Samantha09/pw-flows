/**
 * Agent 运行日志：把关键步骤同时输出到控制台和本地文件。
 * 日志文件默认写在 outputRoot/agent-run.log，便于复盘每次 Agent 运行过程。
 */
import * as fs from 'fs';
import * as path from 'path';

function formatLocalTime(date: Date): string {
    return date.toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
}

export class AgentLogger {
    private readonly filePath: string;

    constructor(outputRoot?: string) {
        this.filePath = path.resolve(outputRoot ?? process.cwd(), 'agent-run.log');
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    }

    log(message: string): void {
        const line = `[${formatLocalTime(new Date())}] ${message}`;
        fs.appendFileSync(this.filePath, `${line}\n`);
        console.log(line);
    }

    error(message: string): void {
        this.log(`[ERROR] ${message}`);
    }

    warn(message: string): void {
        this.log(`[WARN] ${message}`);
    }
}
