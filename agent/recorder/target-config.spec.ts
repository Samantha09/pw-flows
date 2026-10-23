/**
 * target-config 单元测试：验证命名推导、路径推导与必填字段校验。
 */
import { test, expect } from '../../fixtures';
import {
    toPascalCase,
    entityClassName,
    routeFunctionName,
    menuTitle,
    menuParents,
    menuPathText,
    artifactPaths,
    loadTargetConfig,
    tryLoadTargetConfig,
} from './target-config';
import * as path from 'path';

const riskWarningCfg = {
    pageTitle: '风险告警',
    menuPath: ['实时防护', '风险告警'],
    featureSlug: 'realtime-protection',
    pageSlug: 'risk-warning',
};

test('toPascalCase 正确转换 kebab-case', async () => {
    expect(toPascalCase('realtime-protection')).toBe('RealtimeProtection');
    expect(toPascalCase('risk-warning')).toBe('RiskWarning');
    expect(toPascalCase('single')).toBe('Single');
});

test('entityClassName 与 routeFunctionName 推导正确', async () => {
    expect(entityClassName(riskWarningCfg)).toBe('RealtimeProtectionRiskWarningPage');
    expect(routeFunctionName(riskWarningCfg)).toBe('runRealtimeProtectionRiskWarningRoute');
});

test('menuTitle 与 menuParents 推导正确', async () => {
    expect(menuTitle(riskWarningCfg)).toBe('风险告警');
    expect(menuParents(riskWarningCfg)).toEqual(['实时防护']);
    expect(menuPathText(riskWarningCfg)).toBe('实时防护 → 风险告警');
});

test('artifactPaths 推导正确', async () => {
    const demoRoot = path.resolve('/tmp/demo-app');
    const paths = artifactPaths(riskWarningCfg, demoRoot);
    expect(paths.rawManualRec).toBe(path.join(demoRoot, 'raw/realtime-protection/risk-warning.manual.rec.ts'));
    expect(paths.entityFile).toBe(path.join(demoRoot, 'modules/realtime-protection/risk-warning/risk-warning.page.ts'));
    expect(paths.entitySpecFile).toBe(path.join(demoRoot, 'modules/realtime-protection/risk-warning/risk-warning.spec.ts'));
    expect(paths.configFile).toBe(path.join(demoRoot, 'config/realtime-protection/risk-warning.config.json'));
    expect(paths.routeFile).toBe(path.join(demoRoot, 'routes/realtime-protection/risk-warning.route.ts'));
});

test('loadTargetConfig 能加载 risk-warning 配置', async () => {
    const oldTarget = process.env.AGENT_TARGET;
    try {
        process.env.AGENT_TARGET = 'risk-warning';
        const loaded = loadTargetConfig();
        expect(loaded.cfg.pageTitle).toBe('风险告警');
        expect(loaded.entityClassName).toBe('RealtimeProtectionRiskWarningPage');
        expect(loaded.routeFunctionName).toBe('runRealtimeProtectionRiskWarningRoute');
    } finally {
        if (oldTarget === undefined) {
            delete process.env.AGENT_TARGET;
        } else {
            process.env.AGENT_TARGET = oldTarget;
        }
    }
});

test('tryLoadTargetConfig 在未设置 AGENT_TARGET 时返回 null', async () => {
    const oldTarget = process.env.AGENT_TARGET;
    try {
        delete process.env.AGENT_TARGET;
        expect(tryLoadTargetConfig()).toBeNull();
    } finally {
        if (oldTarget === undefined) {
            delete process.env.AGENT_TARGET;
        } else {
            process.env.AGENT_TARGET = oldTarget;
        }
    }
});
