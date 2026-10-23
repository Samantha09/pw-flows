/**
 * lc-core 真实 LLM 冒烟（人工执行，不进 CI）——验收标准第 4 条。
 *
 * 用法（仓库根目录）：
 *   npx tsx agent/lc-core/smoke-real-llm.ts            # claude + deepseek-company 各一条
 *   npx tsx agent/lc-core/smoke-real-llm.ts claude    # 只跑指定 provider
 *
 * 每条用例：单轮纯文本对话（「用一句话介绍你自己」），走完整
 * runAgentLoop → streamWithLangChain → ChatAnthropic 链路，
 * 校验事件序列收束（agent_start→…→agent_end 恰一次）并打印定稿消息与用量。
 * 配置读取 agent.env：claude 用 ANTHROPIC_API_KEY/AGENT_LLM_MODEL，
 * deepseek-company 用 ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY/ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY/ANTHROPIC_MODEL_DEEPSEEK_COMPANY。
 */
import path from 'path';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { loadDotEnv } from '../utils/env';
import { createChatModel, type ChatProvider } from '../llm/chat-model';
import { streamWithLangChain } from './llm/adapter';
import { userText, type AgentMessage } from './llm/message';
import { runAgentLoop } from './loop/agent-loop';
import type { AgentContext, AgentLoopConfig } from './loop/config';
import type { AgentEvent } from './loop/events';

loadDotEnv(path.resolve(process.cwd(), 'agent.env'));

/** 冒烟用的 provider 清单：键为报告名，值为 chat 体系的 provider id（模型构造复用生产入口） */
const PROVIDERS: Record<string, ChatProvider> = {
    claude: 'claude',
    'deepseek-company': 'deepseek_company',
};

/** 按 provider 构造真实模型（复用 agent/llm/chat-model.ts 的生产构造，含 top_p/top_k 剥离等网关兼容） */
function buildModel(provider: string): { model: BaseChatModel; modelName: string } {
    const chatProvider = PROVIDERS[provider];
    if (!chatProvider) {
        throw new Error(`未知 provider: ${provider}（可选 ${Object.keys(PROVIDERS).join(' | ')}）`);
    }
    const model = createChatModel(chatProvider);
    const modelName =
        (model as unknown as { model?: string; modelName?: string }).model ??
        (model as unknown as { modelName?: string }).modelName ??
        'unknown';
    return { model, modelName };
}

/** 跑一条单轮对话，返回事件类型序列与新增消息 */
async function smokeOne(provider: string): Promise<{ types: string[]; messages: AgentMessage[] }> {
    const { model, modelName } = buildModel(provider);
    const context: AgentContext = { messages: [], tools: [] };
    const config: AgentLoopConfig = {
        model: { provider, model: modelName },
        streamFn: streamWithLangChain(model),
    };
    const stream = runAgentLoop([userText('用一句话介绍你自己')], context, config);

    const types: string[] = [];
    for await (const event of stream) {
        types.push((event as AgentEvent).type);
    }
    const messages = await stream.result();
    return { types, messages };
}

/** 校验事件序列收束并打印结果 */
function report(provider: string, types: string[], messages: AgentMessage[]): boolean {
    const okStart = types[0] === 'agent_start';
    const okEnd = types[types.length - 1] === 'agent_end';
    const agentEndCount = types.filter((t) => t === 'agent_end').length;
    const ok = okStart && okEnd && agentEndCount === 1;

    console.log(`\n=== ${provider} ===`);
    console.log(`事件序列（${types.length} 个）: ${types.join(' → ')}`);
    const assistant = messages[messages.length - 1];
    if (assistant?.role === 'assistant') {
        if (assistant.stopReason === 'error') {
            console.log(`❌ 定稿为错误消息: ${assistant.errorMessage ?? '(无 errorMessage)'}`);
            return false;
        }
        const text = assistant.content
            .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
            .map((b) => b.text)
            .join('');
        console.log(`定稿回复: ${text}`);
        console.log(`stopReason: ${assistant.stopReason}, usage: ${JSON.stringify(assistant.usage)}`);
    } else {
        console.log(`定稿消息异常: ${JSON.stringify(messages)}`);
    }
    console.log(ok ? '✅ 收束校验通过' : '❌ 收束校验失败');
    return ok;
}

async function main(): Promise<void> {
    const arg = process.argv[2];
    const providers = !arg || arg === 'all' ? ['claude', 'deepseek-company'] : [arg];

    let allOk = true;
    for (const provider of providers) {
        try {
            const { types, messages } = await smokeOne(provider);
            allOk = report(provider, types, messages) && allOk;
        } catch (error) {
            allOk = false;
            console.error(`\n=== ${provider} ===`);
            console.error(`❌ 冒烟异常: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    console.log(`\n总体: ${allOk ? '✅ 全部通过' : '❌ 存在失败'}`);
    process.exit(allOk ? 0 : 1);
}

void main();
