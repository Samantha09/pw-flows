/**
 * TUI 根组件：消息滚动区 + 状态栏 + 输入框。
 * 完全受控（props 驱动），不持有 ReplController——控制器由 run-tui.ts 装配，
 * 便于用 ink-testing-library 渲染断言。
 * 注意：全文件不用 JSX——Playwright 会把测试链路内所有 JSX 重写为自带 __pw_type 运行时
 * （仅限 CT 用），createElement 不受影响（探针实证）。
 */
import React from 'react';
import { Box, Text, Static } from 'ink';
import type { ConfirmAnswer, ReplMode } from '../repl.js';
import type { DisplayMessage } from './messages.js';
import type { AgentName, TaskItem } from '../view-state.js';
import { InputBox } from './input-box.js';
import { StatusBar } from './status-bar.js';
import { TaskList } from './task-list.js';
import { Markdown } from './markdown.js';
import { ConfirmDialog } from './confirm-dialog.js';

export interface TuiAppProps {
    messages: DisplayMessage[];
    /**
     * 已滚出活动帧的历史消息（spec §4.4）：经 ink Static 渲染——Static 输出落在
     * 活动帧上方、由 ink 增量写入终端滚动缓冲，不会被帧重绘擦除（终审 C1：
     * 直接 ttyOut.write 会被 log-update 的 eraseLines 抹掉）。
     */
    archived?: DisplayMessage[];
    prompt: string;
    mode: ReplMode;
    queueLength: number;
    /** 当前活跃 Agent（事件流驱动，spec 2026-10-21 §4.2） */
    activeAgent: AgentName;
    /** 活动任务列表（空数组不渲染任务区） */
    tasks: TaskItem[];
    /** 会话目标站点；未设置不渲染站点段 */
    targetUrl?: string;
    onSubmit: (line: string) => void;
    onCtrlC: () => void;
    /** 确认答复：true=接受一次 / false=拒绝 / 'always'=接受并记住允许（仅 confirming 态使用） */
    onConfirm: (answer: ConfirmAnswer) => void;
    /** Ctrl+L 清屏（透传 InputBox） */
    onClearScreen?: () => void;
    /** Ctrl+O 进入复制模式（透传 InputBox） */
    onCopyMode?: () => void;
    /**
     * 活体行输入门（透传输入组件）：true=行输入组件可消费按键。
     * run-tui 传 controller 活值，防确认框/输入框切换时的旧监听器竞态。
     */
    isLineInputActive?: () => boolean;
    /** 复制模式挂起中：输入组件吞掉一切按键（透传 InputBox/ConfirmDialog） */
    isSuspended?: () => boolean;
}

const h = React.createElement;

/** 收窄 Static 泛型（ink 4 的 T 无法从 props 推断，h() 调用处会退化成 unknown） */
const ArchivedStatic = Static as React.ComponentType<{
    items: DisplayMessage[];
    children: (item: DisplayMessage, index: number) => React.ReactNode;
}>;

/** 单条消息行：按角色着色（user 绿前缀 / assistant 正文 / tool 灰 / system 暗灰）。
 *  memo 化：轮询/tick 会全量重渲染 App，历史消息对象不变时跳过该行的
 *  Markdown 重解析与 reconciler 比对（评审 finding I5）。 */
export const MessageLine = React.memo(function MessageLine({ message }: { message: DisplayMessage }): React.JSX.Element {
    switch (message.role) {
        case 'user':
            return h(Text, { color: 'green' }, `❯ ${message.text}`);
        case 'assistant':
            // 正文走 Markdown 渲染；流式光标 ▌ 与正文同行尾
            return h(
                Box,
                null,
                h(Markdown, { text: message.text }),
                message.streaming ? h(Text, { key: 'cursor' }, '▌') : null
            );
        case 'tool':
            return h(Text, { color: 'gray' }, `  ${message.text}`);
        default:
            return h(Text, { dimColor: true }, message.text);
    }
});

export function App(props: TuiAppProps): React.JSX.Element {
    const { messages, archived, prompt, mode, queueLength, activeAgent, tasks, targetUrl, onSubmit, onCtrlC, onConfirm, onClearScreen, onCopyMode, isSuspended, isLineInputActive } = props;
    // 输入区双组件常驻（ConfirmDialog + InputBox 用 display:none 互斥显隐），
    // 绝不能条件渲染二选一：React 被动 effect 的订阅/清理晚于 commit，切换瞬间到达的
    // 键会被旧树监听器消费或落入订阅真空（Static 入树后实测必现）。按键由各自
    // 活体门（isActive，键到达时读活值）裁决，订阅从挂载到卸载全程有效、无窗口期。
    const inputArea = h(
        Box,
        { flexDirection: 'column' },
        h(
            Box,
            { display: mode === 'confirming' ? 'flex' : 'none' },
            h(ConfirmDialog, {
                question: prompt,
                onAnswer: onConfirm,
                onCtrlC,
                isSuspended,
                isActive: () => (isLineInputActive ? !isLineInputActive() : mode === 'confirming'),
            })
        ),
        h(
            Box,
            { display: mode === 'confirming' ? 'none' : 'flex' },
            h(InputBox, {
                prompt,
                active: true,
                onSubmit,
                onCtrlC,
                onClearScreen,
                onCopyMode,
                isSuspended,
                isActive: isLineInputActive ?? (() => mode !== 'confirming'),
            })
        )
    );
    return h(
        Box,
        { flexDirection: 'column' },
        // Static 必须在最前：归档区整体位于活动帧之上（ink 约定）。
        // createElement 三参重载对 Static 的泛型 children 推断失效（TS2769），
        // 渲染函数并入 props 传入
        h(ArchivedStatic, { items: archived ?? [], children: (m: DisplayMessage) => h(MessageLine, { key: m.text, message: m }) }),
        h(
            Box,
            { flexDirection: 'column', flexGrow: 1 },
            messages.map((m, i) => h(MessageLine, { key: i, message: m }))
        ),
        h(TaskList, { tasks }),
        h(StatusBar, { mode, queueLength, activeAgent, targetUrl }),
        inputArea
    );
}
