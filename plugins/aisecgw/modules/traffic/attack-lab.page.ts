/**
 * 攻击测试台页实体（只放定位器，无动作）。动作见同目录 traffic.ops.ts。
 * 代理 serve 的测试页（/attack-lab/，见 testPage.html）。
 */
import type { Locator, Page } from '@playwright/test';
import type { BasicProtectionAttackConfig } from '../../data/basic-protection.mock';
import type { RecordedSendTime } from '../../utils/time-format';

/** 攻击触发结果（数据类型，非动作） */
export type BasicProtectionAttackResult = {
    attack: BasicProtectionAttackConfig;
    sendTime: RecordedSendTime;
    responseStatus: number;
    responseStatusText: string;
};

export class AttackLabPageEntity {
    constructor(private readonly page: Page) {}

    get body(): Locator {
        return this.page.locator('body');
    }

    attackButton(buttonText: string): Locator {
        return this.page.getByRole('button', { name: buttonText, exact: true }).first();
    }
}
