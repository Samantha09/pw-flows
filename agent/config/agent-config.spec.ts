import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    loadAgentConfig,
    generateAgentConfig,
    writeAgentConfig,
    getConfigValue,
    missingConfigMessage,
    type AgentConfig,
} from './agent-config';

function createTempDir(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-config-test-'));
}

function writeFile(dir: string, relativePath: string, content: string): void {
    const fullPath = path.join(dir, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf-8');
}

test('loadAgentConfig 从 AGENT_CONFIG_PATH 加载配置', () => {
    const tmp = createTempDir();
    const configPath = path.join(tmp, 'agent.config.json');
    const config: AgentConfig = {
        demoRoot: 'demo-apps/test',
        globalNavSelector: '.custom-sider',
        pageCatalog: [{ name: 'login', className: 'LoginPage', filePath: 'modules/login.page.ts', urlPattern: 'login' }],
        opsCatalog: [{ modulePath: 'modules/auth', functions: ['login'] }],
    };
    fs.writeFileSync(configPath, JSON.stringify(config), 'utf-8');

    const original = process.env.AGENT_CONFIG_PATH;
    process.env.AGENT_CONFIG_PATH = configPath;
    try {
        const loaded = loadAgentConfig();
        expect(loaded.globalNavSelector).toBe('.custom-sider');
        expect(loaded.pageCatalog).toHaveLength(1);
    } finally {
        process.env.AGENT_CONFIG_PATH = original;
    }
});

test('loadAgentConfig 文件不存在时返回空配置', () => {
    const tmp = createTempDir();
    const loaded = loadAgentConfig(tmp);
    expect(loaded).toEqual({});
});

test('loadAgentConfig 校验字段类型', () => {
    const tmp = createTempDir();
    const configPath = path.join(tmp, 'agent.config.json');
    fs.writeFileSync(configPath, JSON.stringify({ globalNavSelector: 123 }), 'utf-8');

    const original = process.env.AGENT_CONFIG_PATH;
    process.env.AGENT_CONFIG_PATH = configPath;
    try {
        expect(() => loadAgentConfig()).toThrow('agent.config.json 中的 globalNavSelector 必须是字符串');
    } finally {
        process.env.AGENT_CONFIG_PATH = original;
    }
});

test('getConfigValue 未配置时返回默认值', () => {
    const config: AgentConfig = {};
    expect(getConfigValue(config, 'globalNavSelector')).toBe('.ant-layout-sider');
    expect(getConfigValue(config, 'spinnerSelector')).toBe('.ant-spin-spinning');
});

test('getConfigValue 使用配置值覆盖默认值', () => {
    const config: AgentConfig = { globalNavSelector: '.custom-sider' };
    expect(getConfigValue(config, 'globalNavSelector')).toBe('.custom-sider');
});

test('generateAgentConfig 扫描 page.ts 生成 pageCatalog', () => {
    const tmp = createTempDir();
    writeFile(
        tmp,
        'modules/real-time-protection/risk-warning/risk-warning.page.ts',
        'export class RealTimeProtectionRiskWarningPage {}'
    );

    const config = generateAgentConfig(tmp);
    expect(config.pageCatalog).toHaveLength(1);
    expect(config.pageCatalog![0]).toEqual({
        name: 'risk-warning',
        className: 'RealTimeProtectionRiskWarningPage',
        filePath: 'modules/real-time-protection/risk-warning/risk-warning.page.ts',
        urlPattern: 'risk-warning|riskWarning',
    });
});

test('generateAgentConfig 扫描 ops.ts 与 auth.ts 生成 opsCatalog', () => {
    const tmp = createTempDir();
    writeFile(
        tmp,
        'modules/real-time-protection/risk-warning/risk-warning.ops.ts',
        'export async function switchToAlarmList() {}\nexport async function switchToIgnoreRecord() {}'
    );
    writeFile(
        tmp,
        'modules/_shared/auth.ts',
        'export async function login() {}\nexport async function ensureLoggedIn() {}'
    );

    const config = generateAgentConfig(tmp);
    const riskOps = config.opsCatalog!.find((o) => o.modulePath.endsWith('risk-warning.ops'));
    expect(riskOps?.functions).toContain('switchToAlarmList');
    expect(riskOps?.functions).toContain('switchToIgnoreRecord');

    const authOps = config.opsCatalog!.find((o) => o.modulePath.endsWith('_shared/auth'));
    expect(authOps?.functions).toEqual(['login', 'ensureLoggedIn']);
});

test('generateAgentConfig 输出通用默认值', () => {
    const tmp = createTempDir();
    const config = generateAgentConfig(tmp);
    expect(config.globalNavSelector).toBe('.ant-layout-sider');
    expect(config.spinnerSelector).toBe('.ant-spin-spinning');
    expect(config.routeOutputDir).toBe('routes/agent-generated');
});

test('writeAgentConfig 写入 agent.config.json', () => {
    const tmp = createTempDir();
    writeFile(tmp, 'modules/login.page.ts', 'export class LoginPage {}');

    const outputPath = writeAgentConfig(tmp);
    expect(outputPath).toBe(path.join(tmp, 'agent.config.json'));
    expect(fs.existsSync(outputPath)).toBe(true);

    const raw = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
    expect(raw.pageCatalog).toHaveLength(1);
    expect(raw.globalNavSelector).toBe('.ant-layout-sider');
});

test('missingConfigMessage 提示运行 init', () => {
    expect(missingConfigMessage()).toContain('npx tsx agent/cli.ts init');
});
