import { test, expect } from '../../fixtures';
import type { Browser, Page } from '@playwright/test';
import type { LoginEnv } from '../state';
import { BrowserSession } from './browser-session';

// 本文件只用 fixtures 的 test/expect，不使用其 page fixture——
// 全程注入假 launcher，不拉真浏览器。
const ENV: LoginEnv = {
    baseUrl: 'http://example.test',
    testServiceUrl: 'http://example.test',
    username: 'u',
    password: 'p',
    ignoreHttpsErrors: true,
};

/** 假 launcher：每次 launch 造一份独立 Browser/Context/Page，并记录调用次数与 goto 目标。 */
function setup() {
    const rec = { launches: 0, closes: 0, logins: 0, gotos: [] as string[], failClose: false, failLogin: false, pages: [] as Page[] };
    const launch = async (_opts: { headless: boolean }): Promise<Browser> => {
        rec.launches += 1;
        const page = {
            goto: async (url: string) => {
                rec.gotos.push(url);
            },
        } as unknown as Page;
        rec.pages.push(page);
        return {
            newContext: async () => ({ newPage: async () => page }),
            close: async () => {
                rec.closes += 1;
                if (rec.failClose) throw new Error('Target page, context or browser has been closed');
            },
        } as never;
    };
    const session = new BrowserSession({
        env: ENV,
        launch,
        login: async () => {
            rec.logins += 1;
            if (rec.failLogin) throw new Error('登录失败');
        },
    });
    return { rec, session };
}

// ---- 会话级目标站点（spec 2026-10-20 session-target-url §3.3）----

test('start：带 targetUrl 时 goto 该地址（不再读 env.baseUrl）', async () => {
    const { rec, session } = setup();

    await session.start('http://target.test/app');

    expect(rec.gotos).toEqual(['http://target.test/app']);
    expect(rec.logins).toBe(1);
});

test('start：未传目标站点抛中文指引错（不拉起浏览器）', async () => {
    const { rec, session } = setup();

    await expect(session.start()).rejects.toThrow(/目标站点未设置/);

    expect(rec.launches).toBe(0);
});

test('start：新建 page 并登录，holder.current 指向该 page', async () => {
    const { rec, session } = setup();

    const page = await session.start('http://example.test');

    expect(rec.launches).toBe(1);
    expect(rec.logins).toBe(1);
    expect(session.holder.current).toBe(page);
    expect(session.holder.current).toBe(rec.pages[0]);
});

test('restart：关旧 browser + 重新 launch + 重新登录，holder.current 换成新 page', async () => {
    const { rec, session } = setup();
    const first = await session.start('http://example.test');

    const second = await session.restart('http://example.test');

    expect(rec.closes).toBe(1);
    expect(rec.launches).toBe(2);
    expect(rec.logins).toBe(2);
    expect(second).not.toBe(first);
    expect(session.holder.current).toBe(second);
});

test('restart：旧 browser.close() 抛错被吞，仍成功重建', async () => {
    const { rec, session } = setup();
    await session.start('http://example.test');
    rec.failClose = true; // 旧实例往往已死，close 会 reject

    const page = await session.restart('http://example.test');

    expect(rec.closes).toBe(1);
    expect(rec.launches).toBe(2);
    expect(session.holder.current).toBe(page);
});

test('close 幂等：连调两次不抛，browser 只关一次', async () => {
    const { rec, session } = setup();
    await session.start('http://example.test');

    await session.close();
    await session.close();

    expect(rec.closes).toBe(1);
});

test('start：登录抛错时，已拉起的 browser 会被关掉后再向上抛（不泄漏窗口）', async () => {
    const { rec, session } = setup();
    rec.failLogin = true;

    await expect(session.start('http://example.test')).rejects.toThrow('登录失败');

    expect(rec.launches).toBe(1);
    // 失败路径也必须回收刚拉起的 browser，否则 headless=false 下每失败一次泄漏一个 Chromium。
    expect(rec.closes).toBe(1);
});

test('close：底层 browser.close() 抛错被吞，不向退出路径二次抛错', async () => {
    const { rec, session } = setup();
    await session.start('http://example.test');
    rec.failClose = true; // 浏览器可能已崩，close 会 reject

    await expect(session.close()).resolves.toBeUndefined();

    expect(rec.closes).toBe(1);
});
