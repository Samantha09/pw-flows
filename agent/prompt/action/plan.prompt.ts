import type { IndexedElement } from '../../utils/page-view';
import { elementDescription } from './element-description';

/** 生成动作计划 prompt。不包含 scroll 操作，避免无意义滚动。 */
export function buildPlanPrompt(
    view: { url: string; title: string; elements: IndexedElement[] },
    goal: string,
    maxActions: number,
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

请根据当前页面状态，直接生成一个**操作计划**，最多包含 ${maxActions} 个动作。
必须返回严格的 JSON 对象，格式如下：
{
  "evaluation_previous_goal": "对上一步目标完成情况的简短评估（可选）",
  "memory": "需要记住的关键信息（可选）",
  "next_goal": "接下来要完成的小目标（一句话）",
  "actions": [
    { "type": "click", "index": 1 },
    { "type": "fill", "index": 2, "value": "根据输入框标签生成的合理值" },
    { "type": "wait" }
  ]
}

说明：
- click：点击指定编号的元素。
- fill：在指定编号的输入框中填入 value。value 必须根据输入框的 placeholder、aria-label 或页面上下文生成**合理且合法**的测试值，不要简单写 "test" 或 "123"。
- wait：等待页面加载或请求完成（仅在需要等待时使用）。
- **不要包含 scroll 操作**，除非某个元素被遮挡需要滚动，否则一律不滚动。
- 计划应优先覆盖不同类型的元素（Tab、按钮、输入框、下拉框、确认/清空/关闭等），避免重复点击同一类元素。
- 对列表/表格页面，应优先尝试完整 CRUD 流程：新增 → 编辑 → 启用/禁用 → 删除，主动点击表格行内的「编辑」「删除」「启用/禁用」等操作按钮。

只返回 JSON，不要有任何额外说明。`;
}
