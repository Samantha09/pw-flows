/**
 * 浏览器脚手架工具：把 BrowserSession.restart() 暴露给模型。
 * 当其它工具报错提示页面/浏览器/上下文已关闭时，模型据此自救；
 * 正常任务不应调用它（见工具描述）。已登记为 SCAFFOLD_TOOLS，不走确认门。
 */
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';
import type { Page } from '@playwright/test';

/** 构造 restart_browser 工具；工具在执行时调用传入的 restart。 */
export function buildRestartBrowserTool(restart: () => Promise<Page>): StructuredToolInterface {
    return tool(
        async () => {
            try {
                await restart();
            } catch (error) {
                // 不吞错：否则模型会以为环境已恢复而反复重试。
                throw new Error(
                    `浏览器重建失败：${error instanceof Error ? error.message : String(error)}`
                );
            }
            return '已重建浏览器会话并重新登录';
        },
        {
            name: 'restart_browser',
            description:
                '重建浏览器会话并重新登录被测站点。当其它工具报错提示浏览器/页面/上下文已关闭时，调用本工具恢复环境后重试。正常执行任务时不要调用。',
            schema: z.object({}),
        }
    );
}
