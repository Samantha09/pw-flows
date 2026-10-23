/**
 * chat-launcher 测试（Task 4, A1e）：cli chat 子命令的 spawn 决策纯函数。
 *
 * 决策规则（spec §5.1 子进程契约）：
 * - 有 goal（trim 后非空）→ 批量入口 agent/chat/batch.ts，extraEnv.AGENT_CHAT_GOAL 原样传递；
 * - 无 goal → 交互入口 agent/chat/main.ts，extraEnv 为空；
 * - headless → extraEnv.AGENT_CHAT_HEADLESS='1'，可与 goal 叠加。
 */
import { test, expect } from '@playwright/test';
import { resolveChatSpawn } from './chat-launcher';

test('无 goal → 交互入口 main.ts，extraEnv 为空', () => {
    expect(resolveChatSpawn({})).toEqual({ script: 'agent/chat/main.ts', extraEnv: {} });
    // 空白 goal 视为未提供
    expect(resolveChatSpawn({ goal: '   ' })).toEqual({ script: 'agent/chat/main.ts', extraEnv: {} });
});

test('有 goal（含空格与中文）→ batch.ts 且 AGENT_CHAT_GOAL 原样传递', () => {
    const goal = '为 风险告警 模块生成测试';
    const plan = resolveChatSpawn({ goal });
    expect(plan.script).toBe('agent/chat/batch.ts');
    expect(plan.extraEnv.AGENT_CHAT_GOAL).toBe(goal);
});

test('headless=true → extraEnv.AGENT_CHAT_HEADLESS=1（与 goal 可叠加）', () => {
    const withHeadless = resolveChatSpawn({ headless: true });
    expect(withHeadless.script).toBe('agent/chat/main.ts');
    expect(withHeadless.extraEnv).toEqual({ AGENT_CHAT_HEADLESS: '1' });

    const both = resolveChatSpawn({ goal: 'g', headless: true });
    expect(both.script).toBe('agent/chat/batch.ts');
    expect(both.extraEnv).toEqual({ AGENT_CHAT_GOAL: 'g', AGENT_CHAT_HEADLESS: '1' });
});
