/**
 * TUI 消息模型与纯函数操作：与 ink 解耦，便于单测。
 * 消息分四类角色：用户输入 / 助手回答 / 工具活动 / 系统提示。
 * 流式输出用 streaming 标记「正在生长的气泡」：token 追加到同一条 assistant 消息，endStream 收尾。
 */

export type DisplayRole = 'user' | 'assistant' | 'tool' | 'system';

export interface DisplayMessage {
    role: DisplayRole;
    text: string;
    /** 流式进行中标记：为 true 时下一个 token 追加到本条而非新开气泡 */
    streaming?: boolean;
}

/** 追加一条消息，返回新数组（不改入参，便于 React 状态更新）。 */
export function appendMessage(list: DisplayMessage[], role: DisplayRole, text: string): DisplayMessage[] {
    return [...list, { role, text }];
}

/** 追加一个流式 token：续最后一条 streaming 气泡；否则新开一条 assistant 气泡。 */
export function appendStreamToken(list: DisplayMessage[], token: string): DisplayMessage[] {
    const last = list[list.length - 1];
    if (last?.role === 'assistant' && last.streaming) {
        return [...list.slice(0, -1), { ...last, text: last.text + token }];
    }
    return [...list, { role: 'assistant', text: token, streaming: true }];
}

/** 流式收尾：清除所有 streaming 标记（回合结束、被打断时调用）。 */
export function endStream(list: DisplayMessage[]): DisplayMessage[] {
    if (!list.some((m) => m.streaming)) return list;
    return list.map((m) => (m.streaming ? { ...m, streaming: false } : m));
}

/** 单字符终端列宽：CJK 宽字符按 2 列计（与终端等宽渲染一致，终审 I3），其余 1 列。 */
function charWidth(ch: string): number {
    return (ch.codePointAt(0) ?? 0) > 0xff ? 2 : 1;
}

/** 消息文本的占行估算：按换行分段、每段按 width 折算（按字符列宽累计），至少 1 行。 */
export function estimateLines(text: string, width: number): number {
    const w = Math.max(1, width);
    return text
        .split('\n')
        .map((seg) => {
            let cols = 0;
            let lines = 1;
            for (const ch of seg) {
                cols += charWidth(ch);
                if (cols > w) {
                    lines += 1;
                    cols = charWidth(ch);
                }
            }
            return lines;
        })
        .reduce((a, b) => a + b, 0);
}

/**
 * 静态历史落盘（spec 2026-10-21 §4.4）：从最老消息开始累计占行，
 * 超出 capacityLines 的消息整体进 dropped（写终端滚动缓冲、移出 ink 帧）。
 * 宁可少滚不多滚：估算偏差的最坏结果只是终端首行被挤出，可接受。
 */
export function rollOut(
    messages: DisplayMessage[],
    capacityLines: number,
    width: number
): { keep: DisplayMessage[]; dropped: DisplayMessage[] } {
    const used = messages.map((m) => estimateLines(m.text, width));
    // 帧内只保「最新且装得下」的消息：从最老开始丢弃，直到尾部累计占行 ≤ 容量
    let tail = used.reduce((a, b) => a + b, 0);
    let cut = 0;
    while (cut < messages.length && tail > capacityLines) {
        tail -= used[cut];
        cut += 1;
    }
    return { keep: messages.slice(cut), dropped: messages.slice(0, cut) };
}
