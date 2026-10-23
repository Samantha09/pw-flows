import { test, expect } from '../../fixtures';
import { extractJson } from './prompts';

test('extractJson parses markdown-wrapped JSON', () => {
    const obj = extractJson<{ a: number }>('```json\n{"a":1}\n```');
    expect(obj.a).toBe(1);
});

test('extractJson parses raw JSON', () => {
    const obj = extractJson<{ b: string }>('{"b":"ok"}');
    expect(obj.b).toBe('ok');
});
