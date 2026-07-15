import type { DomInfo } from './dom-extractor';

export function buildPageMinerPrompt(dom: DomInfo): string {
    return `You are a senior Playwright E2E engineer. Generate a TypeScript page entity class from the DOM summary below.

Requirements:
- Import: \`import { expect, type Page, type Locator } from '@playwright/test';\`
- Class name must be descriptive and end with \`Page\`.
- Constructor: \`constructor(private readonly page: Page) {}\`
- Use getter methods for locators, e.g. \`get submitButton() { return this.page.locator(...); }\`
- Use methods for actions such as \`fillXxx\`, \`clickXxx\`, \`expectLoaded\`.
- Prefer stable selectors in this order: id, data-testid, aria-label, role+name, then class. Avoid XPath.
- Provide an \`expectLoaded()\` method that waits for the page root locator to be visible.
- Output only the TypeScript code inside a markdown \`\`\`typescript block.

DOM summary (URL: ${dom.url}, Title: ${dom.title}):
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`
`;
}
