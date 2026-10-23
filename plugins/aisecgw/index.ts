/**
 * aisecgw 业务插件（Task 6, A+2）。
 *
 * 把 aisecgw 安全网关的业务操作（建应用/策略模板/访问控制规则/发流量等）
 * 以 LangChain StructuredTool 形态注册进 Agent 工具表：
 * - 每个业务 op 注册一个工厂，工厂闭包持有 PluginToolContext（浏览器访问/领域状态/产物目录）；
 * - 工具执行时经 ctx.browser.ensureBrowser() 懒连接取页面——agent 核心不再静态 import 业务模块；
 * - 破坏性判定沿用 runner 层确认门（按工具名，READONLY_OPS 见 agent/chat/capability-tools）。
 */
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { definePwFlowsPlugin } from '../../agent/plugins/types';
import { safeArgsText } from '../../agent/chat/tool-guard';
import { AISecgw_OPS_TOOLS } from './ops.tools';

export default definePwFlowsPlugin({
    id: 'aisecgw-ops',
    description: 'aisecgw 安全网关业务操作：应用/策略模板/访问控制规则管理与流量构造',
    register(api) {
        for (const op of AISecgw_OPS_TOOLS) {
            api.registerTool(
                (ctx) =>
                    tool(
                        async (args: Record<string, unknown>) => {
                            // 与旧 buildOpsTools 同语义：参数脱敏记日志 + 懒连接取页面 + 调业务 handler
                            api.logger.log(`⚠ 调用工具：${op.name} 参数 ${safeArgsText(args)}`);
                            const page = await ctx.browser.ensureBrowser();
                            const result = await op.handler({ page, state: ctx.state }, args);
                            return typeof result === 'string' ? result : JSON.stringify(result ?? null);
                        },
                        {
                            name: op.name,
                            description: op.description,
                            schema: op.inputSchema as z.ZodObject<z.ZodRawShape>,
                        }
                    ),
                { name: op.name }
            );
        }
    },
});
