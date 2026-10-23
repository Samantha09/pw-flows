/**
 * 输入历史纯逻辑：↑↓ 翻阅会话内已提交输入（spec 2026-10-21 §4.3）。
 * 指针语义：navigate 的返回值是「下一个应显示的草稿文本」；
 * 索引 0 为草稿区（暂存用户正在编辑的未提交内容），1..N 为历史（1 最新）。
 */

export interface InputHistory {
    /** 提交入栈：连续重复、trim 为空不入栈；超 cap 丢最旧。 */
    push(text: string): void;
    /**
     * 翻阅：delta -1 向旧、+1 向新。
     * currentDraft 为当前输入框文本（用于离开/回到草稿区时的暂存与还原）。
     * 返回应显示的新草稿；越界停在端点。
     */
    navigate(delta: -1 | 1, currentDraft: string): string;
}

const DEFAULT_CAP = 200;

export function createInputHistory(cap: number = DEFAULT_CAP): InputHistory {
    let entries: string[] = [];
    /** 当前指针：0 = 草稿区，i ≥ 1 指向 entries[entries.length - i] */
    let index = 0;
    let draft = '';

    return {
        push(text: string): void {
            const trimmed = text.trim();
            if (!trimmed) return;
            if (entries[entries.length - 1] === trimmed) return;
            entries = [...entries, trimmed].slice(-cap);
            index = 0;
            draft = '';
        },
        navigate(delta: -1 | 1, currentDraft: string): string {
            if (entries.length === 0) return currentDraft;
            const next = index + (delta === -1 ? 1 : -1);
            if (next < 0) return currentDraft;
            if (next === 0) {
                index = 0;
                return draft;
            }
            if (next > entries.length) return currentDraft;
            if (index === 0) draft = currentDraft; // 离开草稿区：暂存
            index = next;
            return entries[entries.length - index];
        },
    };
}
