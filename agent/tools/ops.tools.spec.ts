import { test, expect } from '../../fixtures';
import { registerOpsTools } from './ops.tools';
import { listTools, clearTools } from './registry';

test.beforeEach(() => clearTools());

test('registerOpsTools registers known ops', () => {
    registerOpsTools();
    const names = listTools().map((t) => t.name);
    expect(names).toContain('addApp');
    expect(names).toContain('addTemplate');
    expect(names).toContain('sendProxyRequest');
});
