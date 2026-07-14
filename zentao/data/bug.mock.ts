/**
 * 禅道提单 mock 数据与参数类型。
 * 产品/项目/默认值在 zentao/zentao.config.ts，按用户要求集中管理。
 */
import { zentaoConfig } from '../zentao.config';

/** 重现步骤编辑器默认模板文本 */
export const STEPS_TEMPLATE = '[步骤][结果][期望]';

export interface BugCreateParams {
    /** 标题（自动加 titlePrefix 前缀，除非已带或已含「自动化」） */
    title: string;
    /** 重现步骤（富文本编辑器内容，纯文本换行即可） */
    steps: string;
    /** 指派人显示名（如 Z:示例用户），不传用配置默认 */
    assignee?: string;
    /** 所属模块（必填校验，如 /示例模块），不传用配置默认 */
    module?: string;
    /** 影响版本（必填校验，如 示例版本），不传用配置默认 */
    build?: string;
    /** 附件文件路径列表（相对 cwd 或绝对路径），不传则不上传 */
    attachments?: string[];
}

/** 带默认值解析后的提单参数 */
export function resolveBugParams(params: BugCreateParams) {
    return {
        title:
            params.title.startsWith(zentaoConfig.bug.titlePrefix) || params.title.includes('自动化')
                ? params.title
                : `${zentaoConfig.bug.titlePrefix}${params.title}`,
        steps: params.steps,
        assignee: params.assignee ?? zentaoConfig.bug.assignee,
        module: params.module ?? zentaoConfig.bug.module,
        build: params.build ?? zentaoConfig.bug.build,
        attachments: params.attachments ?? [],
    };
}
