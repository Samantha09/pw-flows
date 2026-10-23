/**
 * 状态栏：会话模式、当前 Agent、目标站点、队列可视化（spec 2026-10-21 §4.2）。
 * Claude Code 式常驻底栏：段序「● 模式 │ Agent: x │ 站点: xxx │ 队列 N 条 │ 提示」。
 * 注意：不用 JSX（原因见 app.ts 头注）。
 */
import React from 'react';
import { Box, Text } from 'ink';
import type { ReplMode } from '../repl.js';
import type { AgentName } from '../view-state.js';

const h = React.createElement;

export interface StatusBarProps {
    mode: ReplMode;
    queueLength: number;
    /** 当前活跃 Agent（事件流 agent_active 驱动） */
    activeAgent: AgentName;
    /** 会话目标站点；未设置不渲染站点段 */
    targetUrl?: string;
}

const MODE_LABEL: Record<ReplMode, string> = {
    idle: '就绪',
    running: '运行中…',
    confirming: '等待确认',
};

/** 各模式的操作提示（打断/答复文案随态切换） */
const MODE_HINT: Record<ReplMode, string | null> = {
    idle: null,
    running: 'Ctrl+C 打断',
    confirming: 'y/n 答复 · Ctrl+C 拒绝',
};

/** 站点段截断长度：状态栏总宽有限，长 URL 保留协议+主机大致信息即可 */
const URL_MAX = 30;

export function StatusBar({ mode, queueLength, activeAgent, targetUrl }: StatusBarProps): React.JSX.Element {
    const color = mode === 'running' ? 'yellow' : mode === 'confirming' ? 'magenta' : 'green';
    const children = [
        h(Text, { key: 'mode', color }, `● ${MODE_LABEL[mode]}`),
        h(Text, { key: 'agent', color: 'cyan' }, `Agent: ${activeAgent}`),
    ];
    if (targetUrl) {
        const shown = targetUrl.length > URL_MAX ? `${targetUrl.slice(0, URL_MAX - 1)}…` : targetUrl;
        children.push(h(Text, { key: 'site', color: 'blue' }, `站点: ${shown}`));
    }
    if (queueLength > 0) children.push(h(Text, { key: 'queue', color: 'gray' }, `队列 ${queueLength} 条`));
    const hint = MODE_HINT[mode];
    if (hint) children.push(h(Text, { key: 'hint', dimColor: true }, hint));
    return h(Box, { gap: 2 }, ...children);
}
