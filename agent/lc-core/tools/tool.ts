/**
 * 工具契约辅助：zod 参数校验 + zod → JSON Schema 转换。
 *
 * 对标 OpenClaw llm-core/validation.ts 的角色（该校验器基于 typebox，
 * 复刻版按 spec 使用 zod，语义对齐：校验失败抛带字段路径的中文错误，
 * 由 agent-loop 的 prepareToolCall 捕获转为 error toolResult）。
 */
import { z } from 'zod';
import type { AgentToolLike } from '../loop/config';

/** zod 校验失败的错误条目（issue.path 为字段路径数组） */
interface ZodIssueLike {
    path: (string | number)[];
    message: string;
}

/** 把 zod issue 路径格式化为 a.b[0] 形式 */
function formatIssuePath(path: (string | number)[]): string {
    if (path.length === 0) {
        return 'root';
    }
    return path
        .map((segment) => (typeof segment === 'number' ? `[${segment}]` : segment))
        .join('.')
        .replace(/\.\[/g, '[');
}

/**
 * 依据工具的 zod schema 校验模型给出的工具参数。
 * 成功返回 zod 解析结果（z.coerce 等转型在此生效）；
 * 失败抛 Error，消息含工具名、逐字段错误与收到的原始参数（标杆 validateToolArguments 的中文 zod 版）。
 */
export function validateToolArguments(tool: AgentToolLike, args: unknown): unknown {
    const result = tool.schema.safeParse(args);
    if (result.success) {
        return result.data;
    }
    const issues = (result.error as { issues: ZodIssueLike[] }).issues;
    const details = issues.map((issue) => `  - ${formatIssuePath(issue.path)}: ${issue.message}`).join('\n');
    throw new Error(
        `工具 ${tool.name} 参数校验失败:\n${details}\n\n收到的参数:\n${JSON.stringify(args, null, 2)}`,
    );
}

/** JSON Schema 对象（宽松类型，覆盖 provider 工具声明常用字段） */
export type JsonSchema = Record<string, unknown>;

/**
 * zod schema → JSON Schema（递归覆盖常用类型：string/number/integer/boolean/
 * array/object/enum/optional/nullable/describe；未知类型回退 {}）。
 * 用于把 AgentToolLike 声明暴露给 LLM provider（LangChain bindTools）。
 */
export function zodSchemaToJsonSchema(schema: z.ZodType): JsonSchema {
    const def = (schema as unknown as { _def: Record<string, unknown> })._def;
    const typeName = def.typeName as string;

    // optional/nullable 解包：对内层类型递归，且不影响 required 判定（由调用方处理）
    if (typeName === 'ZodOptional' || typeName === 'ZodNullable' || typeName === 'ZodDefault') {
        return zodSchemaToJsonSchema(def.innerType as z.ZodType);
    }
    if (typeName === 'ZodEffects') {
        return zodSchemaToJsonSchema(def.schema as z.ZodType);
    }

    const description = typeof def.description === 'string' ? def.description : undefined;
    const withDescription = (jsonSchema: JsonSchema): JsonSchema => {
        if (description) {
            jsonSchema.description = description;
        }
        return jsonSchema;
    };

    switch (typeName) {
        case 'ZodString':
            return withDescription({ type: 'string' });
        case 'ZodNumber': {
            // z.number().int() 在 _def.checks 里带 { kind: 'int' }
            const checks = (def.checks ?? []) as Array<{ kind: string }>;
            const isInt = checks.some((check) => check.kind === 'int');
            return withDescription({ type: isInt ? 'integer' : 'number' });
        }
        case 'ZodBoolean':
            return withDescription({ type: 'boolean' });
        case 'ZodArray':
            return withDescription({ type: 'array', items: zodSchemaToJsonSchema(def.type as z.ZodType) });
        case 'ZodEnum': {
            const values = def.values as string[];
            return withDescription({ type: 'string', enum: values });
        }
        case 'ZodLiteral':
            return withDescription({ const: def.value });
        case 'ZodObject': {
            const shape = (def.shape as () => Record<string, z.ZodType>)();
            const properties: Record<string, JsonSchema> = {};
            const required: string[] = [];
            for (const [key, value] of Object.entries(shape)) {
                properties[key] = zodSchemaToJsonSchema(value);
                // optional/nullable 字段不进入 required
                const valueTypeName = (value as unknown as { _def: { typeName: string } })._def.typeName;
                if (valueTypeName !== 'ZodOptional' && valueTypeName !== 'ZodNullable' && valueTypeName !== 'ZodDefault') {
                    required.push(key);
                }
            }
            const jsonSchema: JsonSchema = { type: 'object', properties, required };
            return withDescription(jsonSchema);
        }
        default:
            // 未知类型（ZodAny/ZodUnion/ZodTuple 等）：回退空 schema，交由 provider 宽松处理
            return withDescription({});
    }
}
