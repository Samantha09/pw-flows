/**
 * ops 工具：把 registry 中的 Tool 包装为 LangChain StructuredTool，供对话图调用。
 * 破坏性工具经 confirmDestructive 走 HITL 确认；参数先脱敏再记录。
 */
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';
import type { Page } from '@playwright/test';
import type { PageHolder } from './browser-session';
import type { AgentState } from '../state';
import type { Tool as OpsTool } from '../tools/registry';
import { listTools } from '../tools/registry';
import type { AgentLogger } from '../utils/logger';
import { confirmDestructive, safeArgsText } from './tool-guard';

export interface OpsToolsContext {
    state: AgentState;
    /** 当前页面持有者；工具体执行时读 .current */
    page: PageHolder;
    autoApprove?: boolean;
    logger?: AgentLogger;
    /** 默认取 registry.listTools()；测试可注入 stub */
    opsTools?: OpsTool[];
    /**
     * 懒连接回调：页面缺失/已关闭时先拉起浏览器并完成登录再执行 handler。
     * 缺省表示无懒连接（页面不可用时抛「浏览器未连接」）。
     */
    ensureBrowser?: () => Promise<Page>;
}

/** 页面是否不可用：未连接（null/undefined）或已关闭。stub page 可能是无 isClosed 的裸对象，需防御。 */
function pageUnavailable(page: unknown): boolean {
    if (!page) return true;
    const isClosed = (page as { isClosed?: () => boolean }).isClosed;
    return typeof isClosed === 'function' && isClosed();
}

/** 懒连接守卫：页面不可用时 await ensureBrowser；缺省/失败均抛错交由 ToolNode 回喂模型。 */
async function ensurePageReady(ctx: OpsToolsContext): Promise<void> {
    if (!pageUnavailable(ctx.page.current)) return;
    if (!ctx.ensureBrowser) throw new Error('浏览器未连接：本会话未注入懒连接回调');
    await ctx.ensureBrowser();
}

/** 把 registry 的 ops 包装成 StructuredTool。 */
export function buildOpsTools(ctx: OpsToolsContext): StructuredToolInterface[] {
    const ops = ctx.opsTools ?? listTools();

    return ops.map((op) =>
        tool(
            async (args: Record<string, unknown>) => {
                // 破坏性工具：interrupt 确认（autoApprove 或只读时直接放行）
                const outcome = confirmDestructive(op.name, args, { autoApprove: ctx.autoApprove });
                if (outcome.rejection) {
                    ctx.logger?.warn(outcome.rejection);
                    return outcome.rejection;
                }
                ctx.logger?.log(`⚠ 调用工具：${op.name} 参数 ${safeArgsText(args)}`);
                await ensurePageReady(ctx);
                const result = await op.handler({ page: ctx.page.current, state: ctx.state }, args);
                return typeof result === 'string' ? result : JSON.stringify(result ?? null);
            },
            { name: op.name, description: op.description, schema: op.inputSchema as z.ZodObject<z.ZodRawShape> }
        )
    );
}
