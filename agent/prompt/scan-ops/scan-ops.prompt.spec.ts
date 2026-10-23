import { test, expect } from '@playwright/test';
import { buildScanOpsPrompt } from './scan-ops.prompt';
import type { DomInfo } from '../../utils/dom-extractor';

test('scan-ops prompt 包含必要约束', () => {
    const dom: DomInfo = {
        url: 'http://example.com/#/risk-warning',
        title: '风险告警',
        elements: [],
    };
    const prompt = buildScanOpsPrompt(dom, 'RiskWarningPage');
    expect(prompt).toContain('只关注当前页面内容区元素');
    expect(prompt).toContain('pageLocators');
    expect(prompt).toContain('opsFunctions');
    expect(prompt).toContain('http://example.com/#/risk-warning');
    expect(prompt).toContain('RiskWarningPage');
    expect(prompt).not.toContain('XxxPage');
    expect(prompt).toContain('ant-select-search__field');
    expect(prompt).toContain('tabBarContextClass');
    expect(prompt).toContain('.ant-tabs-tabpane-active');
    expect(prompt).toContain('searchByKeyword');
    expect(prompt).toContain('不要拆成 fillSearchKeyword + openCommonSearch');
});
