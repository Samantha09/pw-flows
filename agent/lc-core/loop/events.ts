/**
 * Agent 事件判别联合——对标 OpenClaw agent-core types.ts 的 AgentEvent。
 * 事件序列完整性是硬约束：无论正常/中止/失败，消费端一定收到 agent_end。
 */
import type { AgentMessage, AssistantMessage, ToolResultMessage } from '../llm/message';
import type { AssistantMessageEvent } from '../llm/stream';

/** loop 运行期事件 */
export type AgentEvent =
    | { type: 'agent_start' }
    | { type: 'turn_start' }
    | { type: 'message_start'; message: AgentMessage }
    | { type: 'message_update'; assistantMessageEvent: AssistantMessageEvent; message: AssistantMessage }
    | { type: 'message_end'; message: AgentMessage }
    | {
          type: 'tool_execution_start';
          assistantMessage: AssistantMessage;
          toolCall: Extract<AssistantMessage['content'][number], { type: 'toolCall' }>;
      }
    | {
          type: 'tool_execution_end';
          assistantMessage: AssistantMessage;
          toolCall: Extract<AssistantMessage['content'][number], { type: 'toolCall' }>;
          result: ToolResultMessage;
          isError: boolean;
      }
    | { type: 'turn_end'; message: AssistantMessage; toolResults: ToolResultMessage[] }
    | { type: 'agent_end'; messages: AgentMessage[] };
