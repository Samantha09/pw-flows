import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { createSnapshot, restoreSnapshot } from './git-snapshot';

test('git snapshot restores workspace', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-git-'));
    const cwd = process.cwd();
    process.chdir(dir);
    execSync('git init');
    execSync('git config user.email "agent@test.com"');
    execSync('git config user.name "Agent"');
    fs.writeFileSync('a.txt', 'original');
    execSync('git add . && git commit -m init');

    fs.writeFileSync('a.txt', 'modified');
    createSnapshot('iter-1');
    restoreSnapshot('iter-1');

    expect(fs.readFileSync('a.txt', 'utf-8')).toBe('modified');
    process.chdir(cwd);
});
