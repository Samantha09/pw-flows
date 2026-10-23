import { test, expect } from '../../fixtures';
import { z } from 'zod';
import { AISecgw_OPS_TOOLS } from './ops.tools';

test('AISecgw_OPS_TOOLS 导出全部业务 ops：名/schema 齐备且唯一', () => {
    const names = AISecgw_OPS_TOOLS.map((t) => t.name);
    expect(names).toContain('addApp');
    expect(names).toContain('ensureAppForTemplate');
    expect(names).toContain('deleteAppIfExists');
    expect(names).toContain('setAppProtectionEnabled');
    expect(names).toContain('appCardExists');
    expect(names).toContain('addTemplate');
    expect(names).toContain('bindAppToTemplate');
    expect(names).toContain('setTemplateEnabled');
    expect(names).toContain('addBasicAccessControlRule');
    expect(names).toContain('setBasicAccessControlRuleEnabled');
    expect(names).toContain('setBasicAccessControlRuleAlarm');
    expect(names).toContain('deleteBasicAccessControlRule');
    expect(names).toContain('addNetworkTrafficRule');
    expect(names).toContain('setNetworkTrafficRuleEnabled');
    expect(names).toContain('setNetworkTrafficRuleAlarm');
    expect(names).toContain('deleteNetworkTrafficRule');
    expect(names).toContain('enableBasicProtectionRisks');
    expect(names).toContain('sendProxyRequest');
    expect(names).toContain('sendProxyHostRequest');
    expect(names).toContain('sendBrowserPageRequest');
    expect(names).toContain('sendAttackLabTraffic');
    expect(names).toContain('sendAccessRateTest');
    expect(names).toContain('sendDifyChatTraffic');
    expect(names).toContain('discoverAppInterfaces');

    // 名称唯一、schema 为 zod object、description 非空
    expect(new Set(names).size).toBe(names.length);
    for (const op of AISecgw_OPS_TOOLS) {
        expect(op.inputSchema).toBeInstanceOf(z.ZodObject);
        expect(op.description.length).toBeGreaterThan(0);
    }
});
