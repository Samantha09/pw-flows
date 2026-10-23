/**
 * 测试数据生成器：根据输入框的上下文信息，让 LLM 生成合理的测试值。
 * 避免在测试用例里硬写 "test"、"123" 等通用值。
 */
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage } from '@langchain/core/messages';
import { InputContext, buildInputValuePrompt } from '../prompt/input-value.prompt';

export type { InputContext };

/** 根据输入框上下文生成合理的测试值。 */
export async function generateInputValue(model: BaseChatModel, context: InputContext): Promise<string> {
    const prompt = buildInputValuePrompt(context);
    const message = await model.invoke([new HumanMessage(prompt)]);
    const raw = String(message.text);
    return raw.trim().replace(/^["']|["']$/g, '').replace(/\n/g, '');
}
