import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config';

/**
 * 录制模块专用配置：复用主配置的全部设置（baseURL/登录/慢放），testDir 覆盖
 * modules（单操作用例）与 routes（测试路线）；raw/ 非 .spec.ts 不会被收集。
 * 运行：npx playwright test -c playwright.recordings.config.ts
 */
export default defineConfig({
    ...baseConfig,
    testDir: '.',
});
