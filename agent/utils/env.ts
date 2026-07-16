/**
 * 解析 login.env 文件，转换为 LoginEnv。
 * 支持空行、注释、带引号的值，并去除 URL 末尾斜杠。
 */
import * as fs from 'fs';
import type { LoginEnv } from '../state';

/**
 * 通用的 .env 加载器：把 KEY=VALUE 注入 process.env（仅当该 key 尚未设置时）。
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
        if (!(key in process.env)) {
            process.env[key] = value;
        }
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
