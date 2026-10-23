import { test, expect } from '../../../fixtures';
import { buildPageMinerPrompt } from './page-miner.prompt';

test('buildPageMinerPrompt includes DOM JSON', () => {
    const prompt = buildPageMinerPrompt({
        url: 'https://example.com/list',
        title: 'List',
        elements: [{ tag: 'button', text: 'Add', visible: true, interactable: true, isGlobalNav: false }],
    });
    expect(prompt).toContain('List');
    expect(prompt).toContain('Add');
});
