import { expect, type Page, type Response } from '@playwright/test';
import {
    basicProtectionMocks,
    type BasicProtectionAttackConfig,
    type BasicProtectionAttackKind,
} from '../../../data/basic-protection.mock';
import { recordSendTime, type RecordedSendTime } from '../../../utils/time-format';

const ASSERT_TIMEOUT = 8_000;
const ACTION_TIMEOUT = 10_000;
const DDOS_TIMEOUT = 90_000;

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type BasicProtectionAttackResult = {
    attack: BasicProtectionAttackConfig;
    sendTime: RecordedSendTime;
    responseStatus: number;
    responseStatusText: string;
};

export type BasicProtectionDdosResult = {
    sendTime: RecordedSendTime;
};

/** Web 攻击模拟测试台 */
export class AttackLabPage {
    constructor(private readonly page: Page) {}

    async goto(proxyBaseUrl: string) {
        const normalizedBase = proxyBaseUrl.replace(/\/$/, '');
        await this.page.goto(`${normalizedBase}${basicProtectionMocks.attackLab.path}`);
        await this.page.waitForLoadState('domcontentloaded');
        await this.expectLoaded();
    }

    async expectLoaded() {
        const body = this.page.locator('body');
        await expect(body).toContainText(basicProtectionMocks.attackLab.title, {
            timeout: ASSERT_TIMEOUT,
        });
        await expect(body).toContainText(basicProtectionMocks.attackLab.oneClickTitle, {
            timeout: ASSERT_TIMEOUT,
        });
        await expect(body).toContainText(basicProtectionMocks.attackLab.ddosTitle, {
            timeout: ASSERT_TIMEOUT,
        });
    }

    async triggerAttack(kind: BasicProtectionAttackKind): Promise<BasicProtectionAttackResult> {
        const attack = this.getAttack(kind);
        const responsePromise = this.page.waitForResponse(
            (response) =>
                response.request().method() === attack.method &&
                this.responseMatchesPath(response, attack.path),
            { timeout: ASSERT_TIMEOUT }
        );
        const sendTime = recordSendTime();
        await this.attackButton(attack.buttonText).click({ timeout: ACTION_TIMEOUT });
        const response = await responsePromise;
        return {
            attack,
            sendTime,
            responseStatus: response.status(),
            responseStatusText: response.statusText(),
        };
    }

    async triggerAllNormalAttacks(): Promise<BasicProtectionAttackResult[]> {
        const results: BasicProtectionAttackResult[] = [];
        for (const attack of basicProtectionMocks.attacks) {
            results.push(await this.triggerAttack(attack.kind));
        }
        return results;
    }

    async triggerDdos(): Promise<BasicProtectionDdosResult> {
        await this.setDdosInput('每秒请求次数', basicProtectionMocks.ddos.requestsPerSecond);
        await this.setDdosInput('持续时间 (s)', basicProtectionMocks.ddos.durationSeconds);

        const sendTime = recordSendTime();
        await this.attackButton(basicProtectionMocks.ddos.buttonText).click({
            timeout: ACTION_TIMEOUT,
        });
        await Promise.race([
            this.page
                .getByText(basicProtectionMocks.attackLab.ddosFinishedText)
                .last()
                .waitFor({ state: 'visible', timeout: DDOS_TIMEOUT }),
            expect(this.attackButton(basicProtectionMocks.ddos.buttonText)).toBeEnabled({
                timeout: DDOS_TIMEOUT,
            }),
        ]).catch(async () => {
            await expect(this.attackButton(basicProtectionMocks.ddos.buttonText)).toBeEnabled({
                timeout: DDOS_TIMEOUT,
            });
        });
        return { sendTime };
    }

    private getAttack(kind: BasicProtectionAttackKind): BasicProtectionAttackConfig {
        const attack = basicProtectionMocks.attacks.find((item) => item.kind === kind);
        if (!attack) {
            throw new Error(`未配置基础防护攻击类型「${kind}」`);
        }
        return attack;
    }

    private attackButton(buttonText: string) {
        return this.page.getByRole('button', { name: buttonText, exact: true }).first();
    }

    private responseMatchesPath(response: Response, expectedPath: string): boolean {
        const url = response.url();
        const expectedPrefix = expectedPath.split('?')[0];
        return url.includes(expectedPath) || url.includes(expectedPrefix);
    }

    private async setDdosInput(labelText: string, value: number) {
        const label = this.page
            .locator('label')
            .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(labelText)}\\s*$`) })
            .first();
        const fieldInput = label
            .locator(
                'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " field ")][1]//input'
            )
            .first();
        const antFormInput = label
            .locator('xpath=ancestor::*[contains(@class, "ant-form-item")][1]//input')
            .first();
        const fallbackInput = label.locator('xpath=following-sibling::input[1]').first();
        const target = (await fieldInput.isVisible().catch(() => false))
            ? fieldInput
            : (await antFormInput.isVisible().catch(() => false))
              ? antFormInput
              : fallbackInput;
        await expect(target, `DDoS 输入项「${labelText}」应可见`).toBeVisible({
            timeout: ASSERT_TIMEOUT,
        });
        await target.fill(String(value), { timeout: ACTION_TIMEOUT });
        await expect(target, `DDoS 输入项「${labelText}」应填入 ${value}`).toHaveValue(
            String(value),
            { timeout: ASSERT_TIMEOUT }
        );
    }
}
