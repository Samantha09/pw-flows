import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadLoginEnv } from './env';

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
