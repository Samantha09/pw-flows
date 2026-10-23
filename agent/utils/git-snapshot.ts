/**
 * Git 快照工具：在 Agent 自修复迭代前后 stash 工作区，便于回滚。
 */
import { execSync } from 'child_process';

function snapshotLabel(label: string) {
    return `agent-snapshot-${label}`;
}

function findStashRef(label: string): string | null {
    const list = execSync('git stash list').toString();
    const line = list.split('\n').find((l) => l.includes(snapshotLabel(label)));
    const match = line?.match(/(stash@\{\d+\})/);
    return match?.[1] ?? null;
}

export function createSnapshot(label: string): string {
    execSync(`git stash push -u -m "${snapshotLabel(label)}"`, { stdio: 'pipe' });
    return label;
}

export function restoreSnapshot(label: string) {
    const ref = findStashRef(label);
    if (!ref) {
        throw new Error(`git snapshot not found: ${label}`);
    }
    execSync(`git stash pop ${ref}`, { stdio: 'pipe' });
}

export function dropSnapshot(label: string) {
    const ref = findStashRef(label);
    if (ref) {
        execSync(`git stash drop ${ref}`, { stdio: 'pipe' });
    }
}
