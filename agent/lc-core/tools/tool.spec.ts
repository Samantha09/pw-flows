import { test, expect } from '@playwright/test';
import { z } from 'zod';
import { validateToolArguments, zodSchemaToJsonSchema } from './tool';
import type { AgentToolLike } from '../loop/config';

/** 构造测试工具 */
function makeTool(schema: z.ZodType): AgentToolLike {
    return {
        name: 'read',
        description: '读文件',
        schema,
        risk: 'read',
        execute: async () => [{ type: 'text', text: 'ok' }],
    };
}

test.describe('validateToolArguments：zod 参数校验', () => {
    const tool = makeTool(z.object({ path: z.string(), limit: z.number().optional() }));

    test('合法参数：返回解析结果', () => {
        const parsed = validateToolArguments(tool, { path: '/a.ts', limit: 3 });
        expect(parsed).toEqual({ path: '/a.ts', limit: 3 });
    });

    test('缺必填字段：抛中文错误并含字段路径', () => {
        let caught: Error | undefined;
        try {
            validateToolArguments(tool, { limit: 3 });
        } catch (error) {
            caught = error as Error;
        }
        expect(caught).toBeTruthy();
        expect(caught!.message).toContain('path');
        expect(caught!.message).toContain('read');
    });

    test('类型错误：number 收到字符串，抛错且回显收到的参数', () => {
        let caught: Error | undefined;
        try {
            validateToolArguments(tool, { path: '/a.ts', limit: '三' });
        } catch (error) {
            caught = error as Error;
        }
        expect(caught).toBeTruthy();
        expect(caught!.message).toContain('limit');
        expect(caught!.message).toContain('三');
    });

    test('zod 转型生效：数字字符串经 z.coerce 转 number 后通过', () => {
        const coerceTool = makeTool(z.object({ limit: z.coerce.number() }));
        const parsed = validateToolArguments(coerceTool, { limit: '3' });
        expect(parsed).toEqual({ limit: 3 });
    });
});

test.describe('zodSchemaToJsonSchema：zod → JSON Schema', () => {
    test('对象：properties / required / description', () => {
        const schema = zodSchemaToJsonSchema(
            z.object({
                path: z.string().describe('文件路径'),
                limit: z.number().optional(),
            }),
        );
        expect(schema).toEqual({
            type: 'object',
            properties: {
                path: { type: 'string', description: '文件路径' },
                limit: { type: 'number' },
            },
            required: ['path'],
        });
    });

    test('基础类型与数组/枚举', () => {
        expect(zodSchemaToJsonSchema(z.string())).toEqual({ type: 'string' });
        expect(zodSchemaToJsonSchema(z.number())).toEqual({ type: 'number' });
        expect(zodSchemaToJsonSchema(z.boolean())).toEqual({ type: 'boolean' });
        expect(zodSchemaToJsonSchema(z.array(z.string()))).toEqual({ type: 'array', items: { type: 'string' } });
        expect(zodSchemaToJsonSchema(z.enum(['a', 'b']))).toEqual({ type: 'string', enum: ['a', 'b'] });
    });

    test('嵌套对象与整数', () => {
        const schema = zodSchemaToJsonSchema(
            z.object({ inner: z.object({ count: z.number().int() }) }),
        );
        expect(schema).toEqual({
            type: 'object',
            properties: {
                inner: {
                    type: 'object',
                    properties: { count: { type: 'integer' } },
                    required: ['count'],
                },
            },
            required: ['inner'],
        });
    });

    test('nullable/optional 标记不进入 required', () => {
        const schema = zodSchemaToJsonSchema(z.object({ a: z.string().nullable(), b: z.string().optional() }));
        expect((schema as { required?: string[] }).required).toEqual([]);
    });

    test('未知类型回退为空 schema（{}）', () => {
        expect(zodSchemaToJsonSchema(z.any())).toEqual({});
    });
});
