/**
 * 已发现接口产物路径测试（Task 8, A+3）。
 *
 * discoverAppInterfaces 的接口清单产物必须落隐藏运行时目录
 * .agent-output/app-interfaces.json（会话级产物，不进仓库；maf/ 已删除）。
 */
import { test, expect } from '@playwright/test';
import { resolveAppInterfacesPath } from './traffic.ops';

test('resolveAppInterfacesPath：落 .agent-output 隐藏运行时目录', () => {
    const p = resolveAppInterfacesPath('/repo');
    expect(p).toBe('/repo/.agent-output/app-interfaces.json');
});
