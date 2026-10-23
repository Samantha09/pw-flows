import type { AgentState } from '../../state';

function resourceList(items: { name: string; description: string }[]): string {
    return items.length === 0
        ? '（无）'
        : items.map((i) => `- ${i.name}: ${i.description}`).join('\n');
}

/** 生成测试计划 prompt，用于根据用户目标和可用资源生成结构化测试计划。 */
export function buildTestPlannerPrompt(state: AgentState): string {
    return `你是一名资深的 Playwright E2E 测试架构师。请根据用户目标和可用 page/ops 资源，生成一份结构化的测试计划（JSON）。

用户目标：${state.goal}

已知 page 实体（已有 page entity，需要在操作 UI 元素时优先使用）：
${resourceList(state.availablePages.map((p) => ({ name: p.className, description: `文件: ${p.filePath}${p.urlPattern ? ', URL 模式: ' + p.urlPattern.source : ''}` })))}

可用 ops（高阶业务操作，优先于 page 方法）：
${resourceList(state.availableOps)}

已探索站点地图（标题 -> URL，是否已有 page entity）：
${state.sitemap.map((p) => `- ${p.title}: ${p.url} (hasPageEntity=${p.hasPageEntity})`).join('\n') || '（无）'}

请返回符合以下 Schema 的 JSON 对象（不要 markdown，直接返回原始 JSON）：
{
  "steps": [
    {
      "actor": "ops" | "page" | "assertion" | "traffic",
      "target": "函数或类名，例如 addApp 或 LoginPage",
      "action": "函数或方法名，例如 handler 或 login",
      "args": { "key": "value" },
      "reason": "一句话说明为什么需要这一步"
    }
  ]
}

规则：
- actor='ops'：调用可用 op 函数；target 为 op 名称，action 通常为 'handler'（或实际导出的函数名），args 为函数参数。
- actor='page'：调用已知 page entity 的方法；target 为类名，action 为方法名，args 中不包含隐式的 page 构造函数参数。
- actor='assertion'：添加 expect 断言；target 为 'expect'，action 为 matcher 名称，args 包含实际值和期望值。
- actor='traffic'：调用 sendTraffic；target 为 'sendTraffic'，action 为 'handler'，args 包含流量类型和必要参数。
- 计划应最小但完整。
- 不要发明未在上面的资源列表中出现的资源。
- 对列表/表格类页面，测试计划应优先覆盖完整 CRUD：新增 → 编辑 → 状态切换 → 删除，优先使用 page entity 中已有的行操作方法（如 editLinkFor / deleteLinkFor / toggleSwitchFor）。
`;
}
