import { test, expect } from '../../fixtures';
import { extractSitemapLinks, buildSitemap } from './sitemap-explorer.node';

test('extractSitemapLinks collects visible sidebar-like links', async ({ page }) => {
    await page.setContent(`
    <nav>
      <a href="#/app">Application</a>
      <a href="#/template">Template</a>
      <a href="javascript:;">Noop</a>
    </nav>
  `);
    const links = await extractSitemapLinks(page);
    expect(links.map((l) => l.text)).toEqual(['Application', 'Template']);
});

test('buildSitemap marks known pages by URL pattern', () => {
    const catalog = [
        { name: 'login', className: 'LoginPage', filePath: '', urlPattern: /login/ },
    ];
    const sitemap = buildSitemap(
        [
            { text: 'Login', href: 'https://host/#/login' },
            { text: 'New', href: 'https://host/#/new' },
        ],
        catalog
    );
    expect(sitemap.find((p) => p.title === 'Login')?.hasPageEntity).toBe(true);
    expect(sitemap.find((p) => p.title === 'New')?.hasPageEntity).toBe(false);
});
