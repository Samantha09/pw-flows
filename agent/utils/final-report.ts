/**
 * 终态报告组装（公共模块，Task 1/A1b）。
 *
 * 从体系一 supervisor.node.ts 原样搬迁（报告模板逐字保留，行为无变化），
 * 供批量入口 batch.ts 在 turn 结束后组装 final-report.md 使用。
 * 体系一退役后 supervisor.node.ts 删除，本模块是唯一生产者。
 */
import type { AgentState } from '../state';

/** 组装终态报告。 */
export function buildFinalReport(state: AgentState): string {
    const last = state.testResults[state.testResults.length - 1];
    const passed = Boolean(last?.success);
    const lines = [
        `目标：${state.goal}`,
        `结果：${passed ? '通过' : '未通过'}`,
        `自修复轮次：${state.iteration}/${state.maxIterations}`,
        `拓扑跳数：${state.hopCount}/${state.maxHops}`,
        `生成页面：${state.generatedPages.length} 个`,
        `生成路线：${state.generatedRoutes.length} 条`,
        `生成用例：${state.generatedSpecs.length} 个`,
        `跑测次数：${state.testResults.length}`,
    ];
    if (!passed && last) {
        const first = last.failures[0];
        lines.push(`末次失败：${last.stage}${first ? ` - ${first.title}: ${first.message.split('\n')[0]}` : ''}`);
    }
    if (state.hopCount > state.maxHops) {
        lines.push('跳数超限，疑似死循环');
    }
    return lines.join('\n');
}
