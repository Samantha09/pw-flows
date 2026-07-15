import { test, expect } from '../../fixtures';
import { extractDomInfo } from './dom-extractor';

test('extractDomInfo captures interactive elements', async ({ page }) => {
    await page.setContent(`
    <html><head><title>Demo</title></head>
    <body>
      <button id="btn" data-testid="submit">Save</button>
      <input type="text" aria-label="Username" placeholder="name" />
      <a href="/list">List</a>
    </body></html>
  `);
    const info = await extractDomInfo(page);
    expect(info.title).toBe('Demo');
    expect(info.elements.some((e) => e.dataTestid === 'submit')).toBe(true);
    expect(info.elements.some((e) => e.ariaLabel === 'Username')).toBe(true);
});
