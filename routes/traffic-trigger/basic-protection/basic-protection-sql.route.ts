/**
 * 流量触发子路线：基础防护 SQL 注入（纯函数，可组合）。
 * 委托通用攻击子路线 basic-protection-attack.route.ts（kind='sql'），
 * 保留独立导出名供主路线与单独运行壳引用。
 * 成对清理：basic-protection-sql-cleanup.route.ts（关基础防护总开关）。
 */
import type { Page } from '@playwright/test';
import { runBasicProtectionAttackRoute } from './basic-protection-attack.route';

export async function runBasicProtectionSqlRoute(page: Page) {
    await runBasicProtectionAttackRoute(page, 'sql');
}
