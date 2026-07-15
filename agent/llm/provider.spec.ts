import { test, expect } from '../../fixtures';
import { MockLLMProvider } from './mock.provider';

test('MockLLMProvider returns deterministic response', async () => {
    const provider = new MockLLMProvider('hello');
    const result = await provider.chat([{ role: 'user', content: 'hi' }]);
    expect(result).toBe('hello');
});
