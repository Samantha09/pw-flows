import * as fs from 'fs';
import type { LoginEnv } from '../state';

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
