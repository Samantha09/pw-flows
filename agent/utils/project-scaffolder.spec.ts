/**
 * project-scaffolder 单元测试：验证命名转换、菜单分组和文件内容生成。
 */
import { test, expect } from '../../fixtures';
import {
    toKebabCase,
    toCamelCase,
    toPascalCase,
    groupMenuByTopLevel,
    buildLoginPageEntity,
    buildAuthTs,
    buildModuleMock,
    buildModuleConfig,
    buildMainRoute,
    buildModuleRoute,
    scaffoldDemoProject,
} from './project-scaffolder';
import * as path from 'path';

test('命名转换工具', async () => {
    expect(toKebabCase('实时防护')).toBe('实时防护');
    expect(toKebabCase('RealtimeProtection')).toBe('realtime-protection');
    expect(toCamelCase('实时防护')).toBe('实时防护');
    expect(toCamelCase('Realtime Protection')).toBe('realtimeProtection');
    expect(toPascalCase('risk warning')).toBe('RiskWarning');
    expect(toPascalCase('realtime-protection')).toBe('RealtimeProtection');
});

test('按一级菜单分组', async () => {
    const links = [
        { text: '风险告警', href: '#/realTimeProtection/riskWarning', menuPath: ['实时防护', '风险告警'], menuKeys: ['realtime-protection', 'risk-warning'] },
        { text: '安全审计', href: '#/realTimeProtection/audit', menuPath: ['实时防护', '安全审计'], menuKeys: ['realtime-protection', 'security-audit'] },
        { text: '访问控制', href: '#/accessControl/list', menuPath: ['访问控制'], menuKeys: ['access-control'] },
    ];
    const groups = groupMenuByTopLevel(links);
    expect(groups).toHaveLength(2);
    expect(groups[0].key).toBe('realtime-protection');
    expect(groups[0].pages).toHaveLength(2);
    expect(groups[1].key).toBe('access-control');
    expect(groups[1].pages).toHaveLength(1);
});

test('buildLoginPageEntity 包含关键定位器', async () => {
    const code = buildLoginPageEntity(undefined, 'https://example.com');
    expect(code).toContain('export class LoginPage');
    expect(code).toContain('usernameInput');
    expect(code).toContain('passwordInput');
    expect(code).toContain('submitButton');
    expect(code).toContain('input[type="text"]');
});

test('buildAuthTs 包含 login 和 ensureLoggedIn', async () => {
    const code = buildAuthTs('https://example.com');
    expect(code).toContain('export async function login');
    expect(code).toContain('export async function ensureLoggedIn');
    expect(code).toContain("sessionStorage.getItem('_token')");
});

test('buildModuleMock 包含正确的 page key 和 menuPath', async () => {
    const pages = [
        { text: '风险告警', href: '#/realTimeProtection/riskWarning', menuPath: ['实时防护'], menuKeys: ['realtime-protection'] },
    ];
    const code = buildModuleMock('实时防护', 'realtime-protection', pages);
    expect(code).toContain('export const realtimeProtectionMenu');
    expect(code).toContain('export const realtimeProtectionMock');
    expect(code).toContain('风险告警');
    expect(code).toContain("key: 'risk-warning'");
    expect(code).toContain('menuPath: ["实时防护","风险告警"]');
});

test('buildModuleConfig 包含每个页面的冒烟用例占位', async () => {
    const pages = [
        { text: '风险告警', href: '#/realTimeProtection/riskWarning', menuPath: ['实时防护', '风险告警'], menuKeys: ['realtime-protection', 'risk-warning'] },
    ];
    const code = buildModuleConfig('实时防护', 'realtime-protection', pages);
    const config = JSON.parse(code);
    // 统一三段式结构：_docs/metadata/data，用例集合为 data.testCases
    expect(config.metadata.module).toBe('实时防护');
    expect(config.metadata.moduleKey).toBe('realtime-protection');
    expect(config.metadata.placeholder).toBe(true);
    expect(config.data.testCases).toHaveLength(1);
    expect(config.data.testCases[0].id).toBe('risk-warning');
    expect(config.data.testCases[0].name).toBe('风险告警');
    expect(config.data.testCases[0].steps).toHaveLength(3);
    expect(config.data.testCases[0].steps[0].action).toBe('navigateViaMenu');
});

test('buildMainRoute 包含登录、测试前准备和模块子路线调用', async () => {
    const groups = [
        { title: '实时防护', key: 'realtime-protection', pages: [] },
        { title: '访问控制', key: 'access-control', pages: [] },
    ];
    const code = buildMainRoute(groups);
    expect(code).toContain('export async function runMainRoute');
    expect(code).toContain("test.step('登录'");
    expect(code).toContain("test.step('测试前准备'");
    expect(code).toContain('await login(page)');
    expect(code).toContain('runPreTestSetupRoute(page)');
    expect(code).toContain("runStep('实时防护'");
    expect(code).toContain("runStep('访问控制'");
    expect(code).toContain('runRealtimeProtectionRoute(page)');
    expect(code).toContain('runAccessControlRoute(page)');
});

test('buildModuleRoute 调用各子路线', async () => {
    const pages = [
        { text: '风险告警', href: '#/realTimeProtection/riskWarning', menuPath: ['实时防护', '风险告警'], menuKeys: ['realtime-protection', 'risk-warning'] },
        { text: '安全审计', href: '#/realTimeProtection/audit', menuPath: ['实时防护', '安全审计'], menuKeys: ['realtime-protection', 'security-audit'] },
    ];
    const code = buildModuleRoute('realtime-protection', '实时防护', pages);
    expect(code).toContain('export async function runRealtimeProtectionRoute');
    expect(code).toContain("import { runRiskWarningRoute } from './risk-warning.route';");
    expect(code).toContain("import { runAuditRoute } from './audit.route';");
    expect(code).toContain('await runRiskWarningRoute(page);');
    expect(code).toContain('await runAuditRoute(page);');
});

test('scaffoldDemoProject 生成子页面 ops、route、cleanup 骨架', async () => {
    const menuLinks = [
        { text: '风险告警', href: '#/realTimeProtection/riskWarning', menuPath: ['实时防护', '风险告警'], menuKeys: ['realtime-protection', 'risk-warning'] },
    ];
    const files = scaffoldDemoProject({
        outputRoot: '/tmp/demo',
        menuLinks,
        baseUrl: 'https://example.com',
    });

    const paths = files.map((f) => f.filePath);
    expect(paths).toContain(path.join('/tmp/demo', 'modules/realtime-protection/risk-warning/risk-warning.ops.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/realtime-protection/risk-warning.route.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/realtime-protection/risk-warning.spec.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/realtime-protection/risk-warning-cleanup.route.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/realtime-protection/risk-warning-cleanup.spec.ts'));
});

test('scaffoldDemoProject 生成完整骨架', async () => {
    const menuLinks = [
        { text: '风险告警', href: '#/realTimeProtection/riskWarning', menuPath: ['实时防护', '风险告警'], menuKeys: ['realtime-protection', 'risk-warning'] },
        { text: '访问控制', href: '#/accessControl/accessControl', menuPath: ['访问控制'], menuKeys: ['access-control'] },
    ];
    const files = scaffoldDemoProject({
        outputRoot: '/tmp/demo',
        menuLinks,
        baseUrl: 'https://example.com',
    });

    const paths = files.map((f) => f.filePath);
    expect(paths).toContain(path.join('/tmp/demo', 'modules/_shared/login.page.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'modules/_shared/auth.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'modules/realtime-protection/risk-warning/risk-warning.page.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'modules/realtime-protection/risk-warning/risk-warning.mock.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'modules/access-control/access-control/access-control.page.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'modules/access-control/access-control/access-control.mock.ts'));
    expect(paths).not.toContain(path.join('/tmp/demo', 'data/realtime-protection.mock.ts'));
    expect(paths).not.toContain(path.join('/tmp/demo', 'data/access-control.mock.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'config/realtime-protection.config.json'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/main.route.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/main.spec.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/main-cleanup.route.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/main-cleanup.spec.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/pre-test/pre-test-setup.route.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/pre-test/pre-test-setup.spec.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/pre-test/pre-test-setup-cleanup.route.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/pre-test/pre-test-setup-cleanup.spec.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/realtime-protection/realtime-protection.route.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/realtime-protection/realtime-protection.spec.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/realtime-protection/realtime-protection-cleanup.route.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/access-control/access-control-cleanup.spec.ts'));
    expect(paths).toContain(path.join('/tmp/demo', 'routes/access-control/access-control.route.ts'));
});
