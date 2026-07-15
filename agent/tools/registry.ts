import type { Page } from '@playwright/test';
import type { ZodTypeAny } from 'zod';
import type { AgentState } from '../state';

export interface ToolContext {
    page: Page;
    state: AgentState;
}

export interface Tool {
    name: string;
    description: string;
    inputSchema: ZodTypeAny;
    handler: (ctx: ToolContext, args: unknown) => Promise<unknown>;
}

const tools = new Map<string, Tool>();

export function registerTool(tool: Tool) {
    tools.set(tool.name, tool);
}

export function listTools(): Tool[] {
    return Array.from(tools.values());
}

export async function invokeTool(name: string, ctx: ToolContext, rawArgs: unknown) {
    const tool = tools.get(name);
    if (!tool) {
        throw new Error(`Tool not found: ${name}`);
    }
    const args = tool.inputSchema.parse(rawArgs);
    return tool.handler(ctx, args);
}

export function clearTools() {
    tools.clear();
}
