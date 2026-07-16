/**
 * 已知 page entity 目录。
 * 手动维护已有人工编写的 page 类，供 Agent 在生成计划时复用。
 */
import type { PageCatalogEntry } from '../state';

export function buildPageCatalog(): PageCatalogEntry[] {
    return [
        {
            name: 'login',
            className: 'LoginPage',
            filePath: 'maf/modules/_shared/pages/login.page.ts',
            urlPattern: /login/,
        },
        {
            name: 'llm-application-list',
            className: 'LLMApplicationPage',
            filePath: 'maf/modules/_shared/pages/llm-application.page.ts',
            urlPattern: /businessSetting\/applicationConfiguration/,
        },
        {
            name: 'llm-application-detail',
            className: 'LLMApplicationDetailPage',
            filePath: 'maf/modules/_shared/pages/llm-application-detail.page.ts',
            urlPattern: /appId=/,
        },
        {
            name: 'strategy-template-list',
            className: 'StrategyTemplatePage',
            filePath: 'maf/modules/strategy-template/pages/protection-setting-strategy-template.page.ts',
            urlPattern: /strategyTemplate/,
        },
        {
            name: 'strategy-template-access-control',
            className: 'StrategyTemplateAccessControlPage',
            filePath: 'maf/modules/strategy-template/pages/strategy-template-access-control.page.ts',
            urlPattern: /strategyTemplate.*tab=accessControl/,
        },
        {
            name: 'proxy-test',
            className: 'ProxyTestPageEntity',
            filePath: 'maf/modules/traffic/proxy-test.page.ts',
            urlPattern: /testPage/,
        },
        {
            name: 'security-audit',
            className: 'SecurityAuditPage',
            filePath: 'maf/modules/_shared/pages/security-audit.page.ts',
            urlPattern: /security-audit|securityAudit/,
        },
        {
            name: 'risk-warning',
            className: 'RiskWarningPage',
            filePath: 'maf/modules/_shared/pages/risk-warning.page.ts',
            urlPattern: /risk-warning|riskWarning/,
        },
    ];
}
