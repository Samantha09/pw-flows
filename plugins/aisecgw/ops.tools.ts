/**
 * aisecgw 业务 ops 定义（插件形态，Task 6/A+2）。
 * 纯数据导出：每个工具包含 zod schema 与 handler（只用 page），
 * 由 index.ts 的插件工厂包装为 LangChain StructuredTool 注入 Agent 工具表。
 */
import { z } from 'zod';
import * as appOps from './modules/application/app.ops';
import * as templateOps from './modules/strategy-template/template.ops';
import * as accessControlOps from './modules/access-control/access-control.ops';
import * as basicProtectionOps from './modules/strategy-template/basic-protection.ops';
import * as trafficOps from './modules/traffic/traffic.ops';
import type { AccessControlRuleMock } from './data/strategy-template-access-control.mock';
import type { BasicProtectionAction, BasicProtectionRiskName } from './data/basic-protection.mock';
import type { TrafficConfig } from './utils/send-traffic';
import type { Tool, ToolContext } from '../../agent/tools/registry';

function defineTool<T extends z.ZodTypeAny>(tool: {
    name: string;
    description: string;
    inputSchema: T;
    handler: (ctx: ToolContext, args: z.infer<T>) => Promise<unknown>;
}): Tool {
    return {
        ...tool,
        handler: (ctx: ToolContext, args: unknown) => tool.handler(ctx, args as z.infer<T>),
    };
}

export const AISecgw_OPS_TOOLS: Tool[] = [
    defineTool({
        name: 'addApp',
        description: 'Create a new LLM application by name and runId.',
        inputSchema: z.object({ appName: z.string(), runId: z.string() }),
        handler: async (ctx, args) => appOps.addApp(ctx.page, args.appName, args.runId),
    }),
    defineTool({
        name: 'ensureAppForTemplate',
        description: 'Ensure an app exists and is bound to a template.',
        inputSchema: z.object({ appName: z.string(), runId: z.string(), templateName: z.string() }),
        handler: async (ctx, args) =>
            appOps.ensureAppForTemplate(ctx.page, args.appName, args.runId, args.templateName),
    }),
    defineTool({
        name: 'deleteAppIfExists',
        description: 'Delete an app by name if it exists.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) => appOps.deleteAppIfExists(ctx.page, args.appName),
    }),
    defineTool({
        name: 'setAppProtectionEnabled',
        description: 'Toggle protection switch for an app.',
        inputSchema: z.object({ appName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) => appOps.setAppProtectionEnabled(ctx.page, args.appName, args.enabled),
    }),
    defineTool({
        name: 'appCardExists',
        description: 'Check whether an app card exists in the list.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) => appOps.appCardExists(ctx.page, args.appName),
    }),
    defineTool({
        name: 'addTemplate',
        description: 'Create a strategy template.',
        inputSchema: z.object({ name: z.string(), desc: z.string(), recreate: z.boolean().optional() }),
        handler: async (ctx, args) => templateOps.addTemplate(ctx.page, args.name, args.desc, { recreate: args.recreate }),
    }),
    defineTool({
        name: 'bindAppToTemplate',
        description: 'Bind an app to a strategy template.',
        inputSchema: z.object({ templateName: z.string(), appName: z.string() }),
        handler: async (ctx, args) => templateOps.bindAppToTemplate(ctx.page, args.templateName, args.appName),
    }),
    defineTool({
        name: 'setTemplateEnabled',
        description: 'Enable or disable a strategy template.',
        inputSchema: z.object({ name: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) => templateOps.setTemplateEnabled(ctx.page, args.name, args.enabled),
    }),
    defineTool({
        name: 'addBasicAccessControlRule',
        description: 'Add a basic access control rule to a template.',
        inputSchema: z.object({ templateName: z.string(), rule: z.record(z.unknown()) }),
        handler: async (ctx, args) =>
            accessControlOps.addBasicAccessControlRule(ctx.page, args.templateName, args.rule as AccessControlRuleMock),
    }),
    defineTool({
        name: 'setBasicAccessControlRuleEnabled',
        description: 'Enable or disable a basic access control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setBasicAccessControlRuleEnabled(ctx.page, args.templateName, args.ruleName, args.enabled),
    }),
    defineTool({
        name: 'setBasicAccessControlRuleAlarm',
        description: 'Enable or disable alarm for a basic access control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setBasicAccessControlRuleAlarm(ctx.page, args.templateName, args.ruleName, args.enabled),
    }),
    defineTool({
        name: 'deleteBasicAccessControlRule',
        description: 'Delete a basic access control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string() }),
        handler: async (ctx, args) =>
            accessControlOps.deleteBasicAccessControlRule(ctx.page, args.templateName, args.ruleName),
    }),
    defineTool({
        name: 'addNetworkTrafficRule',
        description: 'Add a network traffic control rule to a template.',
        inputSchema: z.object({ templateName: z.string(), rule: z.record(z.unknown()) }),
        handler: async (ctx, args) =>
            accessControlOps.addNetworkTrafficRule(ctx.page, args.templateName, args.rule as AccessControlRuleMock),
    }),
    defineTool({
        name: 'setNetworkTrafficRuleEnabled',
        description: 'Enable or disable a network traffic control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setNetworkTrafficRuleEnabled(ctx.page, args.templateName, args.ruleName, args.enabled),
    }),
    defineTool({
        name: 'setNetworkTrafficRuleAlarm',
        description: 'Enable or disable alarm for a network traffic control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setNetworkTrafficRuleAlarm(ctx.page, args.templateName, args.ruleName, args.enabled),
    }),
    defineTool({
        name: 'deleteNetworkTrafficRule',
        description: 'Delete a network traffic control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string() }),
        handler: async (ctx, args) =>
            accessControlOps.deleteNetworkTrafficRule(ctx.page, args.templateName, args.ruleName),
    }),
    defineTool({
        name: 'enableBasicProtectionRisks',
        description: 'Enable basic protection risks with optional action.',
        inputSchema: z.object({
            templateName: z.string(),
            risks: z.array(z.object({ name: z.string(), action: z.string().optional() })),
        }),
        handler: async (ctx, args) =>
            basicProtectionOps.enableBasicProtectionRisks(
                ctx.page,
                args.templateName,
                args.risks as { name: BasicProtectionRiskName; action?: BasicProtectionAction }[]
            ),
    }),
    defineTool({
        name: 'sendProxyRequest',
        description: 'Send a raw HTTP request through the app proxy.',
        inputSchema: z.object({
            proxyBaseUrl: z.string(),
            method: z.string().optional(),
            path: z.string().optional(),
            headers: z.record(z.string()).optional(),
            body: z.string().optional(),
        }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'proxyRequest',
                proxyBaseUrl: args.proxyBaseUrl,
                method: args.method,
                path: args.path,
                headers: args.headers,
                body: args.body,
            } as TrafficConfig),
    }),
    defineTool({
        name: 'sendProxyHostRequest',
        description: 'Send an HTTP request through the app proxy with a custom Host header.',
        inputSchema: z.object({
            proxyBaseUrl: z.string(),
            host: z.string(),
            path: z.string().optional(),
        }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'proxyHostRequest',
                proxyBaseUrl: args.proxyBaseUrl,
                host: args.host,
                path: args.path,
            } as TrafficConfig),
    }),
    defineTool({
        name: 'sendBrowserPageRequest',
        description: 'Open a new browser tab through the app proxy.',
        inputSchema: z.object({
            proxyBaseUrl: z.string(),
            path: z.string().optional(),
            headers: z.record(z.string()).optional(),
        }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'browserPage',
                proxyBaseUrl: args.proxyBaseUrl,
                path: args.path,
                headers: args.headers,
            } as TrafficConfig),
    }),
    defineTool({
        name: 'sendAttackLabTraffic',
        description: 'Trigger a basic protection attack lab request.',
        inputSchema: z.object({ proxyBaseUrl: z.string(), kind: z.string() }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'attackLab',
                proxyBaseUrl: args.proxyBaseUrl,
                kind: args.kind,
            } as TrafficConfig),
    }),
    defineTool({
        name: 'sendAccessRateTest',
        description: 'Trigger the access-rate test flow for an app.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, { type: 'accessRateTest', appName: args.appName } as TrafficConfig),
    }),
    defineTool({
        name: 'sendDifyChatTraffic',
        description: 'Send a Dify chat prompt through the app proxy.',
        inputSchema: z.object({
            appName: z.string(),
            prompt: z.string(),
            difySimulationLinkText: z.string().optional(),
        }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'difyChat',
                appName: args.appName,
                prompt: args.prompt,
                difySimulationLinkText: args.difySimulationLinkText,
            } as TrafficConfig),
    }),
    defineTool({
        name: 'discoverAppInterfaces',
        description: 'Discover and save app interfaces to config.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) => trafficOps.discoverAppInterfaces(ctx.page, args.appName),
    }),
];
