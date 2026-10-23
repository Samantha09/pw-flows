import type { IndexedElement } from '../../utils/page-view';
import { elementDescription } from './element-description';

/** 为 LLM 生成动作决策 prompt。 */
export function buildActionPrompt(
    view: { url: string; title: string; elements: IndexedElement[] },
    goal: string,
    history: string[] = []
): string {
    const elementsText = view.elements
        .map((el) => elementDescription(el))
        .join('\n') || '（当前页面没有可交互元素）';

    const historyText =
        history.length > 0
            ? `\n已执行的操作（最近优先）：\n${history.slice(-10).map((h, i) => `${i + 1}. ${h}`).join('\n')}\n`
            : '';

    return `你正在操作一个 Web 应用页面，目标如下：
${goal}

当前页面 URL：${view.url}
当前页面标题：${view.title}

页面中可见的可交互元素已经编号，列表如下（编号为 [N]，请严格按编号选择目标）：
${elementsText}
${historyText}

请根据当前页面状态和已执行操作，决定下一步动作。
必须返回严格的 JSON 对象，格式如下：
{
  "evaluation_previous_goal": "对上一步目标完成情况的简短评估（可选）",
  "memory": "需要记住的关键信息（可选）",
  "next_goal": "接下来要完成的小目标（一句话）",
  "action": {
    "type": "click" | "fill" | "scroll" | "wait" | "done",
    "index": 1,
    "value": "仅在 fill 时填写",
    "direction": "up 或 down，仅在 scroll 时填写"
  }
}

说明：
- click：点击指定编号的元素。
- fill：在指定编号的输入框/文本域中填入 value。value 必须根据输入框的 placeholder、aria-label 或页面上下文生成**合理且合法**的测试值，例如：IP 输入框应填 "192.168.1.1"，名称输入框应填语义相关的名称，不要简单写 "test" 或 "123"。
- scroll：滚动指定编号元素的容器，或整页（不填 index 时）。
- wait：等待页面加载或请求完成。
- done：任务完成，不再执行任何操作。

只返回 JSON，不要有任何额外说明。`;
}
