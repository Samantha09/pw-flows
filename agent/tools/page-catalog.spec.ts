import { test, expect } from '../../fixtures';
import { buildPageCatalog } from './page-catalog';

test('buildPageCatalog includes login and LLM app pages', () => {
    const catalog = buildPageCatalog();
    const names = catalog.map((e) => e.className);
    expect(names).toContain('LoginPage');
    expect(names).toContain('LLMApplicationPage');
});
