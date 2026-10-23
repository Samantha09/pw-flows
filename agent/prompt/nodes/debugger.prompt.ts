import type { AgentState } from '../../state';

/** 生成调试 prompt：输入失败信息与当前代码，输出 PendingFix[] 的 JSON。 */
export function buildDebuggerPrompt(state: AgentState): string {
    const last = state.testResults[state.testResults.length - 1];
    const route = state.generatedRoutes[state.generatedRoutes.length - 1];
    const spec = state.generatedSpecs[state.generatedSpecs.length - 1];
    const failures = last?.failures ?? [];
    return `你是一名资深 Playwright 调试专家。下面是最近一次跑测的失败信息与生成的代码，请给出修复建议。

测试目标：${state.goal}

失败阶段：${last?.stage ?? 'unknown'}（exitCode=${last?.exitCode ?? 'n/a'}）

失败项：
${failures.map((f) => `- [${f.title}] ${f.message}${f.location ? ` @ ${f.location}` : ''}`).join('\n') || '（无结构化失败项，见 stderr）'}

stderr（末尾片段）：
${(last?.stderr ?? '').slice(-2000)}

当前 route 文件（${route?.filePath ?? '无'}）：
\`\`\`typescript
${route?.content ?? ''}
\`\`\`

当前 spec 文件（${spec?.filePath ?? '无'}）：
\`\`\`typescript
${spec?.content ?? ''}
\`\`\`

可用 page 实体：${state.availablePages.map((p) => p.className).join(', ') || '（无）'}
可用 ops：${state.availableOps.map((o) => o.name).join(', ') || '（无）'}
站点地图（标题 -> URL, hasPageEntity）：
${state.sitemap.map((p) => `- ${p.title}: ${p.url} (${p.hasPageEntity})`).join('\n') || '（无）'}

请返回符合下述 Schema 的 JSON 数组（不要 markdown，直接返回原始 JSON），每项为一个修复项：
[
  {
    "filePath": "待修复文件相对路径",
    "type": "selector" | "wait" | "step" | "newPage" | "config",
    "description": "问题描述（中文）",
    "suggestedPatch": "具体修复建议（中文，自然语言）"
  }
]

规则：
- 失败原因是缺少所需页面（计划里用到的页面没有 page entity）时，type 用 "newPage"。
- 能通过改用已存在的 page/ops 资源解决时，type 用 "step" 或 "selector"。
- 至少给一条修复项；不要返回空数组。
`;
}
