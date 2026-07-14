/**
 * 基础防护其余攻击流量触发子路线（单独运行壳，SQL 之外的 6 类攻击）。
 * 按 data/basic-protection.mock.ts 的 attacks 配置循环注册，每类攻击一个用例，
 * 可用 -g 按告警名（如「XSS攻击」）单独运行某一类。
 * 前置：pre-test 路线已建应用/模板（未建先跑 routes/pre-test/pre-test-setup.spec.ts）。
 * 收尾：跑 basic-protection-sql-cleanup.spec.ts 关基础防护总开关。
 */
import { test } from '../../../fixtures';
import { basicProtectionMocks } from '../../../data/basic-protection.mock';
import { runBasicProtectionAttackRoute } from './basic-protection-attack.route';

for (const attack of basicProtectionMocks.attacks) {
    if (attack.kind === 'sql') {
        continue; // SQL 已有独立壳 basic-protection-sql.spec.ts
    }
    test(`流量触发子路线：基础防护 ${attack.expectedAlertNames[0]}（${attack.kind}）`, async ({ page }) => {
        test.setTimeout(300_000);
        await runBasicProtectionAttackRoute(page, attack.kind);
    });
}
