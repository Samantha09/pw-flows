/**
 * 自研单行输入组件（不用 ink-text-input，避开其与 ink 的版本适配风险）。
 * 支持：可打印字符（含中文）插入光标处、左右移动、退格/删除、Enter 提交、Ctrl+C 上抛、
 * ↑↓ 历史翻阅、Tab / 命令循环补全、Ctrl+L 清屏回调。
 * 粘贴多行时整块交给 onSubmit（含换行），续行/命令语义由上层 feedLine 解析。
 * 注意：不用 JSX（原因见 app.ts 头注）。
 */
import React, { useReducer, useRef } from 'react';
import { Box, Text, useInput } from 'ink';
import { createInputHistory } from './input-history.js';
import { commandCandidates } from './command-complete.js';

export interface InputBoxProps {
    /** 提示符（如 'pw-flows> '；确认态时上层传问题文本） */
    prompt: string;
    /** false 时按键忽略（确认对话框独占输入的场景） */
    active: boolean;
    /** 提交一行（可能含换行的粘贴块）；提交后本组件清空输入 */
    onSubmit: (line: string) => void;
    /** Ctrl+C：idle 退出 / 运行中断交由上层决策 */
    onCtrlC: () => void;
    /** Ctrl+L：清屏（上层接 ink.clear()），不清输入草稿 */
    onClearScreen?: () => void;
    /** Ctrl+O：进入复制模式（confirming 态 active=false 天然忽略） */
    onCopyMode?: () => void;
    /** 复制模式挂起中：吞掉一切按键（含 Ctrl+C），恢复键由 run-tui 的 once 消费 */
    isSuspended?: () => boolean;
    /**
     * 活体输入门：键到达那一刻才被调用（读活值，非渲染期闭包）。上层用它防
     * 「组件已渲染切换、旧 useInput 监听器未卸载」的竞态——React 被动 effect 的
     * 清理晚于 commit，窗口期到达的键会被旧树监听器消费（Static 入树后实测必现）。
     * 缺省 undefined = 常开。
     */
    isActive?: () => boolean;
}

const h = React.createElement;

export function InputBox({ prompt, active, onSubmit, onCtrlC, onClearScreen, onCopyMode, isSuspended, isActive }: InputBoxProps): React.JSX.Element {
    // 草稿放 ref：连续按键时 React 尚未重渲染，useState 闭包会读到过期值（实测乱序 'ih'）；
    // ref 无闭包问题，改完 forceRender 触发重绘。
    const draft = useRef({ text: '', cursor: 0 });
    const [, forceRender] = useReducer((c: number) => c + 1, 0);
    // 会话级输入历史（组件随 App 常驻，ref 即会话级）
    const history = useRef(createInputHistory());
    // Tab 补全循环态：候选 + 下标 + 补全前缀（编辑草稿后重新从首项开始）
    const completion = useRef<{ candidates: string[]; index: number; prefix: string } | null>(null);

    const setDraft = (text: string, cursor: number): void => {
        draft.current = { text, cursor };
        forceRender();
    };

    useInput((input, key) => {
        if (isSuspended?.()) return; // 复制模式挂起中：订阅不断、按键全吞（无重挂载竞态的关键）
        if (isActive && !isActive()) return; // 活体门：mode 已切换但旧监听器未卸载的窗口期吞键
        if (key.ctrl && input === 'o' && active) {
            onCopyMode?.();
            return;
        }
        if (key.ctrl && input === 'c') {
            onCtrlC();
            return;
        }
        if (key.ctrl && input === 'l') {
            onClearScreen?.(); // 不清草稿：只清终端屏
            return;
        }
        if (!active) return;
        const d = draft.current;

        if (key.return) {
            if (d.text.trim() !== '') {
                history.current.push(d.text);
                onSubmit(d.text);
            }
            completion.current = null;
            draft.current = { text: '', cursor: 0 };
            forceRender();
            return;
        }
        if (key.upArrow) {
            const shown = history.current.navigate(-1, d.text);
            completion.current = null;
            setDraft(shown, shown.length);
            return;
        }
        if (key.downArrow) {
            const shown = history.current.navigate(1, d.text);
            completion.current = null;
            setDraft(shown, shown.length);
            return;
        }
        if (key.tab) {
            // / 命令循环补全：草稿仍是上次补全结果时按下标循环；被编辑过则重新从候选首项开始
            const state = completion.current;
            if (state && d.text === `/${state.candidates[state.index]}` && d.cursor === d.text.length) {
                const nextIndex = (state.index + 1) % state.candidates.length;
                completion.current = { ...state, index: nextIndex };
                setDraft(`/${state.candidates[nextIndex]}`, state.candidates[nextIndex].length + 1);
                return;
            }
            const prefix = d.text.slice(0, d.cursor); // 只补全光标前部分，行为可预期
            const candidates = commandCandidates(prefix);
            if (candidates.length === 0) return;
            completion.current = { candidates, index: 0, prefix };
            setDraft(`/${candidates[0]}`, candidates[0].length + 1);
            return;
        }
        if (key.backspace) {
            completion.current = null;
            if (d.cursor > 0) {
                draft.current = { text: d.text.slice(0, d.cursor - 1) + d.text.slice(d.cursor), cursor: d.cursor - 1 };
                forceRender();
            }
            return;
        }
        if (key.delete) {
            completion.current = null;
            // 真实终端的 Backspace 键发送 0x7F，ink 4 解析为 delete——无法与真正的
            // 前向删除 [3~ 区分，社区惯例统一按退格处理（评审 finding C1 实证）
            if (d.cursor > 0) {
                draft.current = { text: d.text.slice(0, d.cursor - 1) + d.text.slice(d.cursor), cursor: d.cursor - 1 };
                forceRender();
            }
            return;
        }
        if (key.leftArrow) {
            completion.current = null;
            if (d.cursor > 0) {
                draft.current = { ...d, cursor: d.cursor - 1 };
                forceRender();
            }
            return;
        }
        if (key.rightArrow) {
            completion.current = null;
            if (d.cursor < d.text.length) {
                draft.current = { ...d, cursor: d.cursor + 1 };
                forceRender();
            }
            return;
        }
        if (!input || key.ctrl || key.meta) return;

        if (input.includes('\n')) {
            // 粘贴块：光标前文本 + 粘贴内容合成整块提交（feedLine 负责续行/整块语义），末行留作当前输入
            completion.current = null;
            const merged = d.text.slice(0, d.cursor) + input;
            const lastBreak = merged.lastIndexOf('\n');
            const head = merged.slice(0, lastBreak + 1);
            const tail = merged.slice(lastBreak + 1);
            if (head.trim() !== '') {
                history.current.push(head.trimEnd());
                onSubmit(head);
            }
            draft.current = { text: tail, cursor: tail.length };
            forceRender();
            return;
        }

        completion.current = null;
        draft.current = {
            text: d.text.slice(0, d.cursor) + input + d.text.slice(d.cursor),
            cursor: d.cursor + input.length,
        };
        forceRender();
    });

    const { text, cursor } = draft.current;

    // 光标可视化：首字符反色（光标在末尾时空格反色）
    const before = text.slice(0, cursor);
    const after = text.slice(cursor);
    const cursorBlock = after.length > 0 ? h(Text, { key: 'c', inverse: true }, after[0]) : h(Text, { key: 'c', inverse: true }, ' ');
    return h(
        Box,
        null,
        h(Text, { color: 'cyan' }, prompt),
        h(Text, null, before),
        cursorBlock,
        after.length > 0 ? h(Text, null, after.slice(1)) : null
    );
}
