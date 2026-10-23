/**
 * 确认对话框：破坏性操作（如执行命令）前向用户要一次明确答复。
 * y / Enter 接受，n / Esc 拒绝，其余键忽略；答案经 onAnswer 上抛，
 * 由上层换算成一行 'y'/'n' 走 ReplController.handleLine（decideLine confirming 分支）。
 * 注意：不用 JSX（原因见 app.ts 头注）。
 */
import React from 'react';
import { Box, Text, useInput } from 'ink';
import type { ConfirmAnswer } from '../tool-guard.js';

export interface ConfirmDialogProps {
    /** 问题文本（controller confirming 态的 prompt 即问题；已含按键提示，见 tool-guard） */
    question: string;
    /** 用户答复：true=接受一次 / false=拒绝 / 'always'=接受并记住允许 */
    onAnswer: (answer: ConfirmAnswer) => void;
    /** Ctrl+C：上抛给上层走 controller.interrupt()（确认态即拒绝该确认） */
    onCtrlC: () => void;
    /** 复制模式挂起中：吞掉一切按键（含 y/n/Ctrl+C），恢复键由 run-tui 的 once 消费 */
    isSuspended?: () => boolean;
    /** 活体输入门：键到达时读活值；false 时 y/n 不生效（卸载竞态防护，同 InputBox） */
    isActive?: () => boolean;
}

const h = React.createElement;

export function ConfirmDialog({ question, onAnswer, onCtrlC, isSuspended, isActive }: ConfirmDialogProps): React.JSX.Element {
    useInput((input, key) => {
        if (isSuspended?.()) return; // 复制模式挂起中：按键全吞，恢复后由 once 之后的按键生效
        if (isActive && !isActive()) return; // 活体门：已离开 confirming 但旧监听器未卸载的窗口期吞键
        if (key.ctrl && input === 'c') {
            onCtrlC();
            return;
        }
        if (key.return || input === 'y' || input === 'Y') {
            onAnswer(true);
            return;
        }
        if (input === 'a' || input === 'A') {
            onAnswer('always'); // 记住允许：持久化进 agent.permissions.local.json
            return;
        }
        if (key.escape || input === 'n' || input === 'N') {
            onAnswer(false);
        }
        // 其余键忽略，避免误触
    });

    // 提示文案由 question 自带（tool-guard 按 rememberable 生成），此处不再拼接——
    // 长问题换行时拼接 hint 会插进参数中间（实测显示串行），独立成行根治。
    return h(
        Box,
        { flexDirection: 'column' },
        h(Box, { gap: 1 }, h(Text, { color: 'magenta' }, '❓'), h(Text, { bold: true }, question))
    );
}
