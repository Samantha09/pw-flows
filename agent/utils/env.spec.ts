import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadChatEnv, loadLoginEnv } from './env';

test('loadLoginEnv parses login.env', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-env-'));
    const file = path.join(dir, 'login.env');
    fs.writeFileSync(
        file,
        `BASE_URL=https://host/
TEST_SERVICE_URL=http://svc/
LOGIN_USERNAME=user
LOGIN_PASSWORD=pass
IGNORE_HTTPS_ERRORS=1
`
    );
    const env = loadLoginEnv(file);
    expect(env.baseUrl).toBe('https://host');
    expect(env.username).toBe('user');
    expect(env.ignoreHttpsErrors).toBe(true);
});

test('loadChatEnv：从环境变量读凭据，baseUrl 恒空串，忽略 BASE_URL', () => {
    const env = loadChatEnv({
        BASE_URL: 'https://should-be-ignored/',
        TEST_SERVICE_URL: 'http://svc/',
        LOGIN_USERNAME: 'chat-user',
        LOGIN_PASSWORD: 'chat-pass',
        IGNORE_HTTPS_ERRORS: '0',
    } as NodeJS.ProcessEnv);
    expect(env.baseUrl).toBe('');
    expect(env.testServiceUrl).toBe('http://svc');
    expect(env.username).toBe('chat-user');
    expect(env.password).toBe('chat-pass');
    expect(env.ignoreHttpsErrors).toBe(false); // '0' 为 false，与 loadLoginEnv 同语义
});
