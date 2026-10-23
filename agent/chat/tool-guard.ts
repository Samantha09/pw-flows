/**
 * 工具守卫：破坏性工具的 HITL 确认门 + 参数凭据脱敏。
 * 确认门用 LangGraph 原生 interrupt()：仅在「破坏性且未 autoApprove」时抛中断，
 * resume 值 { accept } 为真才放行；被拒时返回中文拒绝语（不执行副作用）。
 */
import { interrupt } from '@langchain/langgraph';
import { isDestructiveTool } from './capability-tools';
import { deriveAllowRules } from './permissions';

/** 确认答复：true=接受一次 / false=拒绝 / 'always'=接受并记住允许（持久化）。 */
export type ConfirmAnswer = boolean | 'always';

/** 命中即脱敏的字段名（值替换为 ***），避免 token/密码写入日志与确认提示。 */
export const SENSITIVE_KEY = /(authorization|cookie|token|password|passwd|secret|api[-_]?key|credential|auth)/i;

/** 递归脱敏：对象/数组中命中敏感字段名的值替换为 ***，其余递归处理。 */
export function redactArgs(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(redactArgs);
    }
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
            out[key] = SENSITIVE_KEY.test(key) ? '***' : redactArgs(val);
        }
        return out;
    }
    return value;
}

/** 把工具参数序列化为安全字符串：敏感字段脱敏后再 JSON 化。 */
export function safeArgsText(args: Record<string, unknown>): string {
    return JSON.stringify(redactArgs(args));
}

/** interrupt() 的入参载荷，也是 ChatRunner 交给 confirm 回调的对象。 */
export interface ConfirmRequest {
    tool: string;
    argsText: string;
    question: string;
    /** 本次调用能否「记住允许」：能派生出安全规则才 true（UI 据此显示 a 选项）。 */
    rememberable: boolean;
}

/** 确认门结果：rejection 非空=拒绝（回喂模型的中文拒绝语）；remember=批准且要求记住允许。 */
export interface ConfirmOutcome {
    rejection: string | null;
    remember: boolean;
}

/**
 * 破坏性工具确认门。
 * 直接放行时 rejection=null；interrupt() 恢复后按 resume 值生成结果。
 * 注意：interrupt() 靠抛 GraphInterrupt 传播，调用方不得用 try/catch 吞掉。
 */
export function confirmDestructive(
    name: string,
    args: Record<string, unknown>,
    opts: { autoApprove?: boolean } = {}
): ConfirmOutcome {
    if (!isDestructiveTool(name) || opts.autoApprove) {
        return { rejection: null, remember: false };
    }
    const argsText = safeArgsText(args);
    const rememberable = deriveAllowRules(name, args).length > 0;
    const hint = rememberable ? '[y 确认 / n 取消 / a 记住允许]' : '[y 确认 / n 取消]';
    const answer = interrupt<ConfirmRequest, { accept?: boolean; remember?: boolean } | undefined>({
        tool: name,
        argsText,
        question: `工具 ${name} 可能产生写操作副作用，参数 ${argsText}，是否继续？${hint} `,
        rememberable,
    });
    const accepted = !!answer?.accept;
    return {
        rejection: accepted ? null : `用户拒绝执行 ${name}`,
        remember: accepted && answer?.remember === true,
    };
}
