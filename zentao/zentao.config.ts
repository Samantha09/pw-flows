/**
 * 禅道对接配置：目标产品/项目、提单默认值。
 * 改动这里即可切换提单归属，无需动代码。
 */
export const zentaoConfig = {
    /** 示例产品 */
    product: {
        id: YOUR_PRODUCT_ID,
        name: '示例产品',
    },
    /** 示例项目 */
    project: {
        id: YOUR_PROJECT_ID,
        name: '示例项目',
    },
    /** 提单默认值（所属模块/影响版本为表单必填项） */
    bug: {
        /** 指派人显示名 */
        assignee: 'Z:示例用户',
        /** 所属模块（用户选定） */
        module: '/示例模块',
        /** 影响版本（用户选定最新 示例 构建） */
        build: '示例版本',
        /** 自动化创建的 bug 标题前缀，便于识别与清理 */
        titlePrefix: '【自动化测试】',
    },
} as const;
