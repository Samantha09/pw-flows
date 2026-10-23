/**
 * diagnoseAgent 工具组：读日志/会话状态（只读）+ 经 hooks 的修复动作（破坏性，走确认门）。
 * 修复副作用一律经 ChatRunner 注入的 DiagnoseHooks 出图执行，本模块不直接持有 session/runner，
 * 保证 supervisor 层可独立组装、runner 单测可 stub（spec 2026-10-20 diagnoseAgent §2/§4）。
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';

/** 诊断工具名单：supervisor 分组（DIAGNOSE_TOOL_NAMES）与确认门白名单共用。 */
export const DIAGNOSE_TOOL_NAMES = [
    'read_agent_log',
    'get_session_state',
    'reset_conversation',
    'rerun_last_turn',
] as const;

/** 只读诊断工具：入确认门只读白名单（READONLY_OPS），执行不弹确认。 */
export const DIAGNOSE_READONLY_NAMES: readonly string[] = ['read_agent_log', 'get_session_state'];

/** 修复动作的出图钩子；由 ChatRunner 构造时注入，工具内不直接持会话对象。 */
export interface DiagnoseHooks {
    /** 清空对话历史（保留页面与环境），同 /reset 语义。 */
    resetConversation(): Promise<void> | void;
    /** 重跑上一条用户输入，同用户手动再发一次。 */
    rerunLastTurn(): Promise<void> | void;
    /** 最近一条用户输入；runner 在 turn 入口写入，rerun 的展示/回显用。 */
    lastUserInput?: string;
}

export interface DiagnoseToolsOptions {
    /** 日志文件路径；缺省 cwd/agent-run.log（与 AgentLogger 同规则）。 */
    logPath?: string;
    /** 会话摘要构造函数（runner 闭包），get_session_state 的输出。 */
    sessionSummary?: () => string;
}

const MAX_LOG_LINES = 200;

/** 构造诊断工具组；hooks 缺省时修复工具返回中文「不支持」说明，不抛错。 */
export function buildDiagnoseTools(
    hooks: DiagnoseHooks | undefined,
    opts: DiagnoseToolsOptions
): StructuredToolInterface[] {
    const logPath = opts.logPath ?? resolve(process.cwd(), 'agent-run.log');

    const readAgentLog = tool(
        async ({ keyword, tailLines }) => {
            let text: string;
            try {
                text = readFileSync(logPath, 'utf-8');
            } catch {
                return `日志文件不存在或不可读：${logPath}`;
            }
            const lines = text.split('\n').filter((l) => l.length > 0);
            const tail = lines.slice(-Math.min(tailLines, MAX_LOG_LINES));
            const matched = keyword ? tail.filter((l) => l.includes(keyword)) : tail;
            const header = `日志 ${logPath} 最近 ${tail.length} 行${keyword ? `（关键字「${keyword}」命中 ${matched.length} 行）` : ''}：`;
            return matched.length > 0 ? `${header}\n${matched.join('\n')}` : `${header}\n（无匹配行）`;
        },
        {
            name: 'read_agent_log',
            description: '读取 agent 运行日志（agent-run.log）最近若干行，可按关键字过滤，用于排查失败根因',
            schema: z.object({
                keyword: z.string().optional().describe('过滤关键字，如错误片段、工具名'),
                tailLines: z.number().int().min(1).max(MAX_LOG_LINES).default(50).describe('读取最近多少行'),
            }),
        }
    );

    const getSessionState = tool(
        async () => opts.sessionSummary?.() ?? '当前会话不支持状态摘要。',
        {
            name: 'get_session_state',
            description: '查看当前会话状态摘要（站点地图、生成产物、测试结果、对话轮数）',
            schema: z.object({}),
        }
    );

    const resetConversation = tool(
        async () => {
            if (!hooks) return '当前会话不支持该操作（未注入诊断钩子）。';
            await hooks.resetConversation();
            return '已清空对话历史（保留页面与环境）。';
        },
        {
            name: 'reset_conversation',
            description: '清空对话历史以排除历史消息导致的确定性失败（破坏性，需用户确认）',
            schema: z.object({}),
        }
    );

    const rerunLastTurn = tool(
        async () => {
            if (!hooks) return '当前会话不支持该操作（未注入诊断钩子）。';
            await hooks.rerunLastTurn();
            const last = hooks.lastUserInput ? `「${hooks.lastUserInput}」` : '（无记录）';
            return `已请求重跑上一条输入：${last}`;
        },
        {
            name: 'rerun_last_turn',
            description: '重跑上一条用户输入，验证修复是否生效（破坏性，需用户确认）',
            schema: z.object({}),
        }
    );

    return [readAgentLog, getSessionState, resetConversation, rerunLastTurn];
}
