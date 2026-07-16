/**
 * 把现有 maf 业务 ops 注册为 Agent 可调用的工具。
 * 每个工具包含 zod schema，方便 LLM 结构化调用。
 */
import { z } from 'zod';
import * as appOps from '../../maf/modules/application/app.ops';
import * as templateOps from '../../maf/modules/strategy-template/template.ops';
import * as accessControlOps from '../../maf/modules/access-control/access-control.ops';
import * as basicProtectionOps from '../../maf/modules/strategy-template/basic-protection.ops';
import * as trafficOps from '../../maf/modules/traffic/traffic.ops';
import type { AccessControlRuleMock } from '../../maf/data/strategy-template-access-control.mock';
import type { BasicProtectionAction, BasicProtectionRiskName } from '../../maf/data/basic-protection.mock';
import type { TrafficConfig } from '../../maf/utils/send-traffic';
import { registerTool } from './registry';
import type { Tool, ToolContext } from './registry';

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

export function registerOpsTools() {
    registerTool(defineTool({
        name: 'addApp',
        description: 'Create a new LLM application by name and runId.',
        inputSchema: z.object({ appName: z.string(), runId: z.string() }),
        handler: async (ctx, args) => appOps.addApp(ctx.page, args.appName, args.runId),
    }));

    registerTool(defineTool({
        name: 'ensureAppForTemplate',
        description: 'Ensure an app exists and is bound to a template.',
        inputSchema: z.object({ appName: z.string(), runId: z.string(), templateName: z.string() }),
        handler: async (ctx, args) =>
            appOps.ensureAppForTemplate(ctx.page, args.appName, args.runId, args.templateName),
    }));

    registerTool(defineTool({
        name: 'deleteAppIfExists',
        description: 'Delete an app by name if it exists.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) => appOps.deleteAppIfExists(ctx.page, args.appName),
    }));

    registerTool(defineTool({
        name: 'setAppProtectionEnabled',
        description: 'Toggle protection switch for an app.',
        inputSchema: z.object({ appName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) => appOps.setAppProtectionEnabled(ctx.page, args.appName, args.enabled),
    }));

    registerTool(defineTool({
        name: 'appCardExists',
        description: 'Check whether an app card exists in the list.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) => appOps.appCardExists(ctx.page, args.appName),
    }));

    registerTool(defineTool({
        name: 'addTemplate',
        description: 'Create a strategy template.',
        inputSchema: z.object({ name: z.string(), desc: z.string(), recreate: z.boolean().optional() }),
        handler: async (ctx, args) => templateOps.addTemplate(ctx.page, args.name, args.desc, { recreate: args.recreate }),
    }));

    registerTool(defineTool({
        name: 'bindAppToTemplate',
        description: 'Bind an app to a strategy template.',
        inputSchema: z.object({ templateName: z.string(), appName: z.string() }),
        handler: async (ctx, args) => templateOps.bindAppToTemplate(ctx.page, args.templateName, args.appName),
    }));

    registerTool(defineTool({
        name: 'setTemplateEnabled',
        description: 'Enable or disable a strategy template.',
        inputSchema: z.object({ name: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) => templateOps.setTemplateEnabled(ctx.page, args.name, args.enabled),
    }));

    registerTool(defineTool({
        name: 'addBasicAccessControlRule',
        description: 'Add a basic access control rule to a template.',
        inputSchema: z.object({ templateName: z.string(), rule: z.record(z.unknown()) }),
        handler: async (ctx, args) =>
            accessControlOps.addBasicAccessControlRule(ctx.page, args.templateName, args.rule as AccessControlRuleMock),
    }));

    registerTool(defineTool({
        name: 'setBasicAccessControlRuleEnabled',
        description: 'Enable or disable a basic access control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setBasicAccessControlRuleEnabled(ctx.page, args.templateName, args.ruleName, args.enabled),
    }));

    registerTool(defineTool({
        name: 'setBasicAccessControlRuleAlarm',
        description: 'Enable or disable alarm for a basic access control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setBasicAccessControlRuleAlarm(ctx.page, args.templateName, args.ruleName, args.enabled),
    }));

    registerTool(defineTool({
        name: 'deleteBasicAccessControlRule',
        description: 'Delete a basic access control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string() }),
        handler: async (ctx, args) =>
            accessControlOps.deleteBasicAccessControlRule(ctx.page, args.templateName, args.ruleName),
    }));

    registerTool(defineTool({
        name: 'addNetworkTrafficRule',
        description: 'Add a network traffic control rule to a template.',
        inputSchema: z.object({ templateName: z.string(), rule: z.record(z.unknown()) }),
        handler: async (ctx, args) =>
            accessControlOps.addNetworkTrafficRule(ctx.page, args.templateName, args.rule as AccessControlRuleMock),
    }));

    registerTool(defineTool({
        name: 'setNetworkTrafficRuleEnabled',
        description: 'Enable or disable a network traffic control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setNetworkTrafficRuleEnabled(ctx.page, args.templateName, args.ruleName, args.enabled),
    }));

    registerTool(defineTool({
        name: 'setNetworkTrafficRuleAlarm',
        description: 'Enable or disable alarm for a network traffic control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setNetworkTrafficRuleAlarm(ctx.page, args.templateName, args.ruleName, args.enabled),
    }));

    registerTool(defineTool({
        name: 'deleteNetworkTrafficRule',
        description: 'Delete a network traffic control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string() }),
        handler: async (ctx, args) =>
            accessControlOps.deleteNetworkTrafficRule(ctx.page, args.templateName, args.ruleName),
    }));

    registerTool(defineTool({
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
    }));

    registerTool(defineTool({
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
    }));

    registerTool(defineTool({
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
    }));

    registerTool(defineTool({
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
    }));

    registerTool(defineTool({
        name: 'sendAttackLabTraffic',
        description: 'Trigger a basic protection attack lab request.',
        inputSchema: z.object({ proxyBaseUrl: z.string(), kind: z.string() }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'attackLab',
                proxyBaseUrl: args.proxyBaseUrl,
                kind: args.kind,
            } as TrafficConfig),
    }));

    registerTool(defineTool({
        name: 'sendAccessRateTest',
        description: 'Trigger the access-rate test flow for an app.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, { type: 'accessRateTest', appName: args.appName } as TrafficConfig),
    }));

    registerTool(defineTool({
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
    }));

    registerTool(defineTool({
        name: 'discoverAppInterfaces',
        description: 'Discover and save app interfaces to config.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) => trafficOps.discoverAppInterfaces(ctx.page, args.appName),
    }));
}
