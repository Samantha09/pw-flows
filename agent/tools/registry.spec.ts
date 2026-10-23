import { test, expect } from '../../fixtures';
import { z } from 'zod';
import { registerTool, listTools, invokeTool, clearTools } from './registry';

test.beforeEach(() => clearTools());

test('registry registers and invokes a tool', async ({ page }) => {
    registerTool({
        name: 'echo',
        description: 'echo',
        inputSchema: z.object({ value: z.string() }),
        handler: async (_ctx, args: unknown) => (args as { value: string }).value + '!',
    });
    expect(listTools()).toHaveLength(1);
    const result = await invokeTool('echo', { page, state: {} as any }, { value: 'hi' });
    expect(result).toBe('hi!');
});
