/**
 * 模型工厂：构造 LangChain ChatAnthropic（Claude / Kimi 端点），取代自研 Provider。
 * 注意：ChatAnthropic 的 maxTokens 只能经构造函数传入（不是 invoke 选项），默认仅 2048；
 * 需要更大输出的调用点必须在此显式给足（见 resolveNodeModel）。
 * 沿用现有 loadDotEnv 行为（agent.env 的值覆盖进程环境变量）。
 */
import * as path from 'path';
import { ChatAnthropic } from '@langchain/anthropic';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { RunnableConfig } from '@langchain/core/runnables';
import { loadDotEnv } from '../utils/env';
import { DeepseekDiagChatModel } from './deepseek-diag.model';

export type ChatProvider = 'claude' | 'kimi' | 'deepseek_company';

const KIMI_DEFAULT_BASE_URL = 'https://api.kimi.com/coding/';
const CLAUDE_DEFAULT_MODEL = 'claude-3-5-sonnet-20241022';
const KIMI_DEFAULT_MODEL = 'kimi-k2.5';

/** 默认 maxTokens；各调用点按需覆盖。 */
export const DEFAULT_MAX_TOKENS = 4096;

/**
 * @langchain/anthropic 把 topP/topK 默认成 -1 并总是写进请求体，
 * Anthropic 兼容端点（Kimi 等）会直接 400：`top_p must be in (0, 1], got -1.000000`。
 * invocationKwargs 在请求体里最后展开，把两键置为 undefined 即整条摘掉
 * （JSON 序列化丢弃 undefined），交由端点按自身默认行为处理——
 * 与 ChatAnthropic 流式分支本就不带这两个键的行为一致。
 */
const OMIT_TOP_P_AND_K = { top_p: undefined, top_k: undefined } satisfies Record<string, undefined>;

/** 纯函数：按给定环境变量构造模型（不读文件，便于单测）。 */
export function buildChatModel(
    env: NodeJS.ProcessEnv,
    provider?: ChatProvider,
    maxTokens?: number
): ChatAnthropic {
    const selected: ChatProvider = provider ?? ((env.AGENT_LLM_PROVIDER as ChatProvider | undefined) ?? 'kimi');
    const tokens = maxTokens ?? DEFAULT_MAX_TOKENS;

    if (selected === 'claude') {
        const apiKey = env.ANTHROPIC_API_KEY;
        if (!apiKey) {
            throw new Error('未找到 Claude 凭据：请在 agent.env 配置 ANTHROPIC_API_KEY，或设置同名环境变量');
        }
        return new ChatAnthropic({
            apiKey,
            model: env.AGENT_LLM_MODEL ?? CLAUDE_DEFAULT_MODEL,
            maxTokens: tokens,
            invocationKwargs: OMIT_TOP_P_AND_K,
        });
    }

    if (selected === 'deepseek_company') {
        // 公司内网 DeepSeek 端点（Anthropic Messages 兼容）：三件套缺一即抛错，
        // 不设默认端点/模型——避免凭据误发到错误服务器（spec 错误处理节）。
        const apiKey = env.ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY;
        if (!apiKey) {
            throw new Error('未找到 DeepSeek 公司端点凭据：请在 agent.env 中配置 ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY，或设置对应环境变量');
        }
        const baseUrl = env.ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY;
        if (!baseUrl) {
            throw new Error('未找到 DeepSeek 公司端点地址：请在 agent.env 中配置 ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY');
        }
        const model = env.ANTHROPIC_MODEL_DEEPSEEK_COMPANY;
        if (!model) {
            throw new Error('未找到 DeepSeek 公司端点模型：请在 agent.env 中配置 ANTHROPIC_MODEL_DEEPSEEK_COMPANY');
        }
        return new DeepseekDiagChatModel({
            apiKey,
            anthropicApiUrl: baseUrl,
            model,
            maxTokens: tokens,
            invocationKwargs: OMIT_TOP_P_AND_K,
        });
    }

    const apiKey = env.ANTHROPIC_AUTH_TOKEN_KIMI;
    if (!apiKey) {
        throw new Error('未找到 Kimi Auth Token：请在 agent.env 中配置 ANTHROPIC_AUTH_TOKEN_KIMI，或设置对应环境变量');
    }
    return new ChatAnthropic({
        apiKey,
        anthropicApiUrl: env.ANTHROPIC_BASE_URL_KIMI ?? KIMI_DEFAULT_BASE_URL,
        model: env.ANTHROPIC_MODEL_KIMI ?? KIMI_DEFAULT_MODEL,
        maxTokens: tokens,
        invocationKwargs: OMIT_TOP_P_AND_K,
    });
}

/** 加载 agent.env 后构造模型（生产入口）。 */
export function createChatModel(provider?: ChatProvider, maxTokens?: number): ChatAnthropic {
    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    return buildChatModel(process.env, provider, maxTokens);
}

/**
 * 流程节点解析模型：调用方注入 configurable.llm 时用之（测试注入 MockChatModel），
 * 否则按调用点所需的 maxTokens 自建——避免落到 ChatAnthropic 的 2048 默认值。
 */
export function resolveNodeModel(config: RunnableConfig | undefined, maxTokens: number): BaseChatModel {
    const injected = config?.configurable?.llm as BaseChatModel | undefined;
    return injected ?? createChatModel(undefined, maxTokens);
}
