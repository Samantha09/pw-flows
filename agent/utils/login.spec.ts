import { test, expect } from '../../fixtures';
import * as http from 'http';
import type { AddressInfo } from 'net';
import type { LoginEnv } from '../state';
import { loginIfFormPresent } from './login';

const ENV: LoginEnv = {
    baseUrl: '',
    testServiceUrl: '',
    username: 'u',
    password: 'p',
    ignoreHttpsErrors: true,
};

/** 本地 HTTP 服务：给 page 一个真实 origin（about:blank 下 sessionStorage 拒绝访问）；charset 防中文选择器乱码。 */
async function serve(html: string): Promise<{ url: string; close: () => Promise<void> }> {
    const server = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<meta charset="utf-8">${html}`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

test('loginIfFormPresent：无登录表单的页面直接跳过，不抛「未识别到登录表单」（外站免登录）', async ({
    page,
}) => {
    const app = await serve('<h1>欢迎</h1><p>这是一个没有登录表单的外站。</p>');
    try {
        await page.goto(app.url);
        await expect(loginIfFormPresent(page, ENV)).resolves.toBeUndefined();
    } finally {
        await app.close();
    }
});

test('loginIfFormPresent：页面已有 _token（已登录）直接返回', async ({ page }) => {
    const app = await serve('<input id="userName"><input type="password">');
    try {
        await page.goto(app.url);
        await page.evaluate(() => sessionStorage.setItem('_token', 'preset'));

        await expect(loginIfFormPresent(page, ENV)).resolves.toBeUndefined();
    } finally {
        await app.close();
    }
});

test('loginIfFormPresent：有登录表单则正常执行登录', async ({ page }) => {
    const app = await serve(
        `<input id="userName"><input type="password" name="password">
         <button type="button" onclick="sessionStorage.setItem('_token','ok')">登录</button>`
    );
    try {
        await page.goto(app.url);

        await loginIfFormPresent(page, ENV);

        const token = await page.evaluate(() => sessionStorage.getItem('_token'));
        expect(token).toBe('ok');
    } finally {
        await app.close();
    }
});
