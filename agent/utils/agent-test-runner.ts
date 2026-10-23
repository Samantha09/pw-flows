/**
 * 测试执行器：默认 spawn playwright，也可由调用方注入实现（便于单测/图测试）。
 * list reporter 文本解析为 best-effort：exit code 为主，文本为辅，且有兜底失败项。
 */
import { spawn } from 'child_process';
import type { TestFailure, TestResult } from '../state';

export interface AgentRunner {
    run(specPath: string, opts: { cwd: string; env?: NodeJS.ProcessEnv }): Promise<TestResult>;
}

/** 从 playwright list reporter stdout 解析失败项（退出码 0 视为无失败）。 */
export function parsePlaywrightListOutput(stdout: string, stderr: string, exitCode: number): TestFailure[] {
    if (exitCode === 0) return [];
    const titles: string[] = [];
    const titleRegex = /^\s*\d+\)\s+(.+?)\s*$/gm;
    let m: RegExpExecArray | null;
    while ((m = titleRegex.exec(stdout)) !== null) {
        titles.push(m[1].trim());
    }
    const tail = (stderr || stdout).trim().split('\n').slice(-20).join('\n');
    if (titles.length > 0) {
        return titles.map((title) => ({ title, message: tail }));
    }
    return [{ title: '运行失败', message: tail }];
}

/** 默认执行器：spawn `npx playwright test <spec> --workers=1 --reporter=list`。 */
export function createPlaywrightRunner(): AgentRunner {
    return {
        run(specPath, opts): Promise<TestResult> {
            return new Promise<TestResult>((resolve) => {
                const started = process.hrtime.bigint();
                const finish = (r: Omit<TestResult, 'durationMs'>) =>
                    resolve({ ...r, durationMs: Number(process.hrtime.bigint() - started) / 1e6 });

                const child = spawn('npx', ['playwright', 'test', specPath, '--workers=1', '--reporter=list'], {
                    cwd: opts.cwd,
                    env: { ...process.env, ...opts.env },
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
                let stdout = '';
                let stderr = '';
                child.stdout?.on('data', (d) => (stdout += d.toString()));
                child.stderr?.on('data', (d) => (stderr += d.toString()));
                child.on('error', (err) => {
                    finish({
                        success: false,
                        stage: 'runtime',
                        stdout,
                        stderr: `${stderr}\n${err.message}`,
                        exitCode: 1,
                        failures: [{ title: '执行器启动失败', message: err.message }],
                        specPath,
                    });
                });
                child.on('close', (code) => {
                    const exitCode = code ?? 1;
                    finish({
                        success: exitCode === 0,
                        stage: 'runtime',
                        stdout,
                        stderr,
                        exitCode,
                        failures: parsePlaywrightListOutput(stdout, stderr, exitCode),
                        specPath,
                    });
                });
            });
        },
    };
}
