/**
 * TaskList 任务列表：活动任务的常驻展示（spec 2026-10-21 §4.2）。
 * 最多 3 行，超出折叠为「…还有 N 条」；空列表不渲染。
 * 注意：不用 JSX（原因见 app.ts 头注）。
 */
import React from 'react';
import { Box, Text } from 'ink';
import type { TaskItem } from '../view-state.js';

const h = React.createElement;

/** 帧内最多渲染的任务行数（与状态栏合计不超过两行余量，避免挤占输入区） */
const MAX_SHOWN = 3;

export interface TaskListProps {
    tasks: TaskItem[];
}

export function TaskList({ tasks }: TaskListProps): React.JSX.Element | null {
    if (tasks.length === 0) return null;
    const shown = tasks.slice(0, MAX_SHOWN);
    const rest = tasks.length - shown.length;
    const children = shown.map((t, i) => h(Text, { key: t.taskId ?? i, color: 'yellow' }, `⣿ ${t.label}`));
    if (rest > 0) children.push(h(Text, { key: 'more', dimColor: true }, `…还有 ${rest} 条`));
    return h(Box, { flexDirection: 'column' }, ...children);
}
