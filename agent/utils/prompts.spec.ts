import { test, expect } from '../../fixtures';
import { buildPageMinerPrompt } from './prompts';

test('buildPageMinerPrompt includes DOM JSON', () => {
    const prompt = buildPageMinerPrompt({
        url: 'https://example.com/list',
        title: 'List',
        elements: [{ tag: 'button', text: 'Add', visible: true, interactable: true }],
    });
    expect(prompt).toContain('List');
    expect(prompt).toContain('Add');
});
