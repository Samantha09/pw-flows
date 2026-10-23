import { test, expect } from '../../fixtures';
import { parseChatEnv, buildRunnerOptions, resolveUiMode, createBrowserGate } from './main';
import type { LoginEnv } from '../state';
import { MockChatModel } from '../llm/mock-chat-model';
import { BrowserSession } from './browser-session';
import type { Browser, Page } from '@playwright/test';

const ENV: LoginEnv = {
    baseUrl: 'http://example.test',
    testServiceUrl: 'http://example.test',
    username: 'u',
    password: 'p',
    ignoreHttpsErrors: true,
};

test('parseChatEnv：maxHops 默认 25，autoApprove 解析布尔', () => {
    expect(parseChatEnv({}).maxHops).toBe(25);
    expect(parseChatEnv({}).autoApprove).toBe(false);
    expect(parseChatEnv({ AGENT_CHAT_MAX_HOPS: '5' }).maxHops).toBe(5);
    expect(parseChatEnv({ AGENT_CHAT_MAX_HOPS: 'abc' }).maxHops).toBe(25);
    expect(parseChatEnv({ AGENT_CHAT_AUTO_APPROVE: '1' }).autoApprove).toBe(true);
    expect(parseChatEnv({ AGENT_CHAT_AUTO_APPROVE: 'true' }).autoApprove).toBe(true);
    expect(parseChatEnv({ AGENT_CHAT_AUTO_APPROVE: '0' }).autoApprove).toBe(false);
});

test('buildRunnerOptions 组装 env/page/model + 会话参数，并透传 restartBrowser', () => {
    const model = new MockChatModel('');
    const holder = { current: {} as never };
    const restart = async () => ({}) as never;

    const opts = buildRunnerOptions(ENV, holder, model, { maxHopsPerTurn: 7, autoApprove: true, restartBrowser: restart });

    expect(opts.env).toBe(ENV);
    expect(opts.model).toBe(model);
    // page 现为持有者：断言引用同一性（不再需要 Playwright 1.61 的 Page 特判绕行）
    expect(opts.page).toBe(holder);
    expect(opts.maxHopsPerTurn).toBe(7);
    expect(opts.autoApprove).toBe(true);
    expect(opts.restartBrowser).toBe(restart);
});

test('buildRunnerOptions 透传 diagnoseHooks 到 ChatRunnerOptions（终审 I-2，生产入口接线）', () => {
    const model = new MockChatModel('');
    const holder = { current: {} as never };
    const diagnoseHooks = {
        resetConversation() {},
        rerunLastTurn() {},
    };

    const opts = buildRunnerOptions(ENV, holder, model, { diagnoseHooks });

    expect(opts.diagnoseHooks).toBe(diagnoseHooks);
});

test('buildRunnerOptions 透传 ensureBrowser 到 ChatRunnerOptions', () => {
    const model = new MockChatModel('');
    const holder = { current: {} as never };
    const ensure = async () => ({}) as never;

    const opts = buildRunnerOptions(ENV, holder, model, { ensureBrowser: ensure });

    expect(opts.ensureBrowser).toBe(ensure);
});

test('buildRunnerOptions：缺省加载权限 allowlist（内置集非空），显式传入优先', () => {
    const model = new MockChatModel('');
    const holder = { current: {} as never };

    const defaulted = buildRunnerOptions(ENV, holder, model);
    expect(defaulted.permissionRules?.length).toBeGreaterThan(0);

    const rules = [{ tool: 'reset_conversation' }];
    const explicit = buildRunnerOptions(ENV, holder, model, { permissionRules: rules });
    expect(explicit.permissionRules).toBe(rules);
});

test('resolveUiMode：TTY 默认 tui，AGENT_CHAT_UI=plain 走 plain，非 TTY 强制 plain', () => {
    expect(resolveUiMode({}, true)).toBe('tui');
    expect(resolveUiMode({ AGENT_CHAT_UI: 'plain' }, true)).toBe('plain');
    expect(resolveUiMode({ AGENT_CHAT_UI: 'tui' }, true)).toBe('tui');
    // 非 TTY（管道/CI）强制 plain，防止 ink 挂死
    expect(resolveUiMode({}, false)).toBe('plain');
    expect(resolveUiMode({ AGENT_CHAT_UI: 'tui' }, false)).toBe('plain');
});

// ---- 浏览器连接门（终审 I-1/I-2：懒连接失败可重试、/login 真重连）----

/** 假 session 工厂：launch/login 可编程失败，记录调用序列。 */
function makeFakeSession(opts: { failLogins?: number } = {}) {
    const rec = { launches: 0, closes: 0, restarts: 0, logins: 0 };
    let remainingFails = opts.failLogins ?? 0;
    const session = new BrowserSession({
        env: ENV,
        launch: async (): Promise<Browser> => {
            rec.launches += 1;
            const page = { goto: async () => null } as unknown as Page;
            return {
                newContext: async () => ({ newPage: async () => page }),
                close: async () => {
                    rec.closes += 1;
                },
            } as never;
        },
        login: async () => {
            rec.logins += 1;
            if (remainingFails > 0) {
                remainingFails -= 1;
                throw new Error('登录失败');
            }
        },
    });
    // restart 走真实现（关旧 + start），无需 spy：用 closes/launches 计数断言
    return { rec, session };
}

test('createBrowserGate：未设目标抛中文错，且不拉起浏览器', async () => {
    const { rec, session } = makeFakeSession();
    const gate = createBrowserGate(session, () => undefined);

    await expect(gate.ensureBrowser()).rejects.toThrow(/目标站点未设置/);

    expect(rec.launches).toBe(0);
});

test('createBrowserGate：start 失败后可重试不 wedge（started 仅在成功后置位）', async () => {
    const { rec, session } = makeFakeSession({ failLogins: 1 });
    const gate = createBrowserGate(session, () => 'http://a.test');

    await expect(gate.ensureBrowser()).rejects.toThrow('登录失败');

    const page = await gate.ensureBrowser();
    expect(page).toBeDefined();
    expect(rec.launches).toBe(2); // 失败那次也回收并允许重试
});

test('createBrowserGate：启动成功后 ensure 直接复用 holder，不再 launch', async () => {
    const { rec, session } = makeFakeSession();
    const gate = createBrowserGate(session, () => 'http://a.test');

    await gate.ensureBrowser();
    await gate.ensureBrowser();

    expect(rec.launches).toBe(1);
});

test('createBrowserGate：reconnect 在已启动时重建浏览器（/login 真重连，终审 I-1）', async () => {
    const { rec, session } = makeFakeSession();
    const gate = createBrowserGate(session, () => 'http://b.test');

    await gate.ensureBrowser();
    const page = await gate.reconnect();

    expect(rec.closes).toBe(1); // 关旧
    expect(rec.launches).toBe(2); // 起新
    expect(session.holder.current).toBe(page);
});
