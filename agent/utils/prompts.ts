/** 从 LLM 响应中提取 JSON，兼容 markdown 代码块包裹。 */
export function extractJson<T>(text: string): T {
    const trimmed = text.trim();
    const codeBlock = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    const jsonText = codeBlock ? codeBlock[1].trim() : trimmed;
    return JSON.parse(jsonText) as T;
}

/** 从 LLM 响应中提取 TypeScript 代码块内容。 */
export function extractCodeBlock(text: string): string {
    const trimmed = text.trim();
    const match = trimmed.match(/```(?:typescript|ts)?\s*([\s\S]*?)\s*```/);
    return match ? match[1].trim() : trimmed;
}
