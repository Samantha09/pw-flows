/**
 * 流量触发子路线（通用，纯函数，可组合）：基础防护攻击流量触发。
 * 确认已登录 → 绑定模板与应用 → 启用该攻击对应的风险项（总开关+规则+告警+阻断）
 * → 经代理发攻击流量 → 断言 405 阻断 + 风险告警记录对应告警。
 * 攻击参数（按钮/方法/路径/预期告警）全部来自 data/basic-protection.mock.ts 的 attacks 配置，
 * 风险项按「告警名 ∈ 攻击预期告警」从 riskConfigs 反查（LFI 会同时启用本地文件包含+路径遍历）。
 * 依赖 pre-test 路线已建好「AI安全网关自动化测试应用/模板」（未建则绑定步骤报错提示）。
 * 成对清理：basic-protection-sql-cleanup.route.ts（关基础防护总开关，全部攻击子路线共用）。
 */
import { expect, type Page } from '@playwright/test';
import { test } from '../../../fixtures';
import {
    basicProtectionMocks,
    type BasicProtectionAttackKind,
} from '../../../data/basic-protection.mock';
import { RiskWarningPage } from '../../../modules/_shared/pages/risk-warning.page';
import { ensureLoggedIn } from '../../../modules/_shared/auth';
import { bindAppToTemplate } from '../../../modules/strategy-template/template.ops';
import { enableBasicProtectionRisks } from '../../../modules/strategy-template/basic-protection.ops';
import { triggerAttackLabTraffic } from '../../../modules/traffic/traffic.ops';
import {
    PREPARED_APP_NAME,
    PREPARED_PROXY_BASE_URL,
    PREPARED_TEMPLATE_NAME,
} from '../../pre-test/pre-test-setup.route';

/** 攻击类型 → 需启用的风险项（按预期告警名反查 riskConfigs，LFI 命中两项）。 */
function risksForAttack(kind: BasicProtectionAttackKind) {
    const attack = basicProtectionMocks.attacks.find((item) => item.kind === kind);
    if (!attack) {
        throw new Error(`未配置基础防护攻击类型「${kind}」`);
    }
    const expectedAlerts: readonly string[] = attack.expectedAlertNames;
    const risks = basicProtectionMocks.riskConfigs
        .filter((risk) => expectedAlerts.includes(risk.alertName))
        .map((risk) => ({ name: risk.riskName, action: '阻断' as const }));
    if (risks.length === 0) {
        throw new Error(`攻击类型「${kind}」未匹配到任何基础防护风险项`);
    }
    return { attack, risks };
}

/** 单类攻击子路线：配策略 → 发流量 → 断言 405 + 风险告警。 */
export async function runBasicProtectionAttackRoute(page: Page, kind: BasicProtectionAttackKind) {
    const { attack, risks } = risksForAttack(kind);
    const riskNames = risks.map((risk) => risk.name).join('、');
    const urlPath = attack.path.split('?')[0];

    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step(`绑定模板「${PREPARED_TEMPLATE_NAME}」与应用「${PREPARED_APP_NAME}」`, async () => {
        await bindAppToTemplate(page, PREPARED_TEMPLATE_NAME, PREPARED_APP_NAME);
    });

    await test.step(`启用基础防护 ${riskNames}（总开关+规则+告警+阻断）`, async () => {
        await enableBasicProtectionRisks(page, PREPARED_TEMPLATE_NAME, risks);
    });

    let responseStatus = 0;
    let sendTime: Awaited<ReturnType<typeof triggerAttackLabTraffic>>['sendTime'];
    await test.step(`经代理发起「${attack.buttonText}」流量`, async () => {
        const result = await triggerAttackLabTraffic(page, PREPARED_PROXY_BASE_URL, kind);
        responseStatus = result.responseStatus;
        sendTime = result.sendTime;
        expect(responseStatus, `「${attack.buttonText}」流量应被基础防护阻断（405）`).toBe(405);
    });

    for (const alertName of attack.expectedAlertNames) {
        await test.step(`风险告警记录「${alertName}」`, async () => {
            await new RiskWarningPage(page).expectBasicProtectionAlertCreatedOrUpdated({
                appName: PREPARED_APP_NAME,
                alertName,
                sendTime: sendTime!,
                eventResult: basicProtectionMocks.blockedEventResult,
                method: attack.method,
                url: urlPath,
                logNumGreaterThan: 0,
            });
        });
    }
}

/** 其余攻击子路线（SQL 之外的全部攻击类型，按 mock 顺序逐个执行）。 */
export async function runBasicProtectionOtherAttacksRoute(page: Page) {
    for (const attack of basicProtectionMocks.attacks) {
        if (attack.kind === 'sql') {
            continue;
        }
        await test.step(`流量触发子路线：基础防护 ${attack.expectedAlertNames[0]}`, async () => {
            await runBasicProtectionAttackRoute(page, attack.kind);
        });
    }
}
