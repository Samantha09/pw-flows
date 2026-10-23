/**
 * 解析 login.env 文件，转换为 LoginEnv。
 * 支持空行、注释、带引号的值，并去除 URL 末尾斜杠。
 */
import * as fs from 'fs';
import type { LoginEnv } from '../state';

/**
 * 通用的 .env 加载器：把 KEY=VALUE 注入 process.env，文件中的值优先于已存在的环境变量。
 * 支持空行、注释、带引号的值。
 */
export function loadDotEnv(filePath: string): Record<string, string> {
    const vars: Record<string, string> = {};
    if (!fs.existsSync(filePath)) {
        return vars;
    }
    const content = fs.readFileSync(filePath, 'utf-8');
    for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        vars[key] = value;
        process.env[key] = value;
    }
    return vars;
}

export function loadLoginEnv(filePath: string): LoginEnv {
    if (!fs.existsSync(filePath)) {
        throw new Error(`login.env not found: ${filePath}`);
    }
    const content = fs.readFileSync(filePath, 'utf-8');
    const vars: Record<string, string> = {};
    for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        vars[key] = value;
    }
    return {
        baseUrl: (vars.BASE_URL || '').replace(/\/$/, ''),
        testServiceUrl: (vars.TEST_SERVICE_URL || '').replace(/\/$/, ''),
        username: vars.LOGIN_USERNAME || '',
        password: vars.LOGIN_PASSWORD || '',
        ignoreHttpsErrors: vars.IGNORE_HTTPS_ERRORS !== '0',
    };
}

/**
 * chat Agent 的凭据来源（spec 2026-10-20 session-target-url §3.4）：
 * 与 login.env 解耦，从 agent.env（main() 里先 loadDotEnv 注入 process.env）读同名键，
 * 迁移成本最小；baseUrl 恒为空串——目标站点是运行时状态 state.targetUrl，不走配置。
 */
export function loadChatEnv(env: NodeJS.ProcessEnv): LoginEnv {
    return {
        baseUrl: '',
        testServiceUrl: (env.TEST_SERVICE_URL || '').replace(/\/$/, ''),
        username: env.LOGIN_USERNAME || '',
        password: env.LOGIN_PASSWORD || '',
        ignoreHttpsErrors: env.IGNORE_HTTPS_ERRORS !== '0',
    };
}
