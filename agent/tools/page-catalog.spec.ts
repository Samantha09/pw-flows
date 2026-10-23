import { test, expect } from '../../fixtures';
import { buildPageCatalog } from './page-catalog';
import type { AgentConfig } from '../config/agent-config';

test('buildPageCatalog 从配置读取页面目录', () => {
    const config: AgentConfig = {
        pageCatalog: [
            { name: 'login', className: 'LoginPage', filePath: 'modules/login.page.ts', urlPattern: 'login' },
            { name: 'llm-application', className: 'LLMApplicationPage', filePath: 'modules/llm-application.page.ts', urlPattern: 'llm-application|llmApplication' },
        ],
    };
    const catalog = buildPageCatalog(config);
    const names = catalog.map((e) => e.className);
    expect(names).toContain('LoginPage');
    expect(names).toContain('LLMApplicationPage');
    expect(catalog[0].urlPattern).toBeInstanceOf(RegExp);
});

test('buildPageCatalog 无配置时返回空数组', () => {
    const catalog = buildPageCatalog({});
    expect(catalog).toEqual([]);
});
