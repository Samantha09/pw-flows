/** 输入框上下文，用于生成合理的测试值。 */
export interface InputContext {
    /** 输入框的 placeholder、aria-label、name 或相邻标签文本 */
    label?: string;
    /** 输入框类型，例如 text、number、email、password */
    type?: string;
    /** 页面/表单上下文描述 */
    pageContext?: string;
}

/** 根据输入框上下文生成输入值生成 prompt。 */
export function buildInputValuePrompt(context: InputContext): string {
    const label = context.label ?? '未知名输入框';
    const type = context.type ?? 'text';
    const pageContext = context.pageContext ?? 'Web 应用页面';

    return `你正在为自动化测试生成输入值。

页面上下文：${pageContext}
输入框类型：${type}
输入框标签/提示：${label}

请根据以上信息生成一个**合理、合法、可运行**的测试值。
要求：
- 如果是 IP/域名类输入，返回真实格式的值（如 192.168.1.1 或 example.com）。
- 如果是名称/关键字类输入，返回与标签语义相关的值。
- 如果是数字/ID 类输入，返回合理的数字。
- 只返回最终值字符串，不要有任何解释、引号或 markdown。`;
}
