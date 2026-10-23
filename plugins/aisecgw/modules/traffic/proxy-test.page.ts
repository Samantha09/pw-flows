/**
 * 代理目标静态页实体（只放定位器，无动作）。动作见同目录 traffic.ops.ts。
 * e2e/testPage.html（Nginx 下载测试服务）。
 */
import type { Locator, Page } from '@playwright/test';

export class ProxyTestPageEntity {
    constructor(private readonly page: Page) {}

    get heading(): Locator {
        return this.page.getByRole('heading', { name: 'Nginx 下载测试服务' });
    }

    get body(): Locator {
        return this.page.locator('body');
    }

    difySimulationLink(linkText: string): Locator {
        return this.page.getByRole('link', { name: linkText });
    }

    /** 「访问速率测试」入口链接（流量控制/延迟节流的触发入口） */
    get accessRateTestLink(): Locator {
        return this.page.getByRole('link', { name: '访问速率测试' });
    }

    /** 速率测试页「开始访问速率测试」按钮 */
    get startRateTestButton(): Locator {
        return this.page.getByRole('button', { name: '开始访问速率测试' });
    }
}
