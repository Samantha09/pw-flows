/** 录屏运行专用配置：继承 recordings 配置，开视频 + 保留产物到 _video/。
 *  注意：fixtures.ts 的 sharedContext 自建 context 会绕过 use.video，
 *  故通过 MAF_RECORD_VIDEO 环境变量让 fixtures 开启 recordVideo（config 在 worker 中也会加载）。
 *  另：channel: 'chrome'（本机 Chrome）录屏兼容性差，录屏运行改回 Playwright 自带 chromium。 */
import * as path from 'path';
import baseConfig from './playwright.recordings.config';
import { defineConfig } from '@playwright/test';

process.env.MAF_RECORD_VIDEO = path.resolve(__dirname, '_video');

const projects = (baseConfig.projects ?? []).map((project) => {
    const use = { ...(project.use ?? {}) } as Record<string, unknown>;
    delete use.channel;
    return { ...project, use };
});

export default defineConfig({
    ...baseConfig,
    preserveOutput: 'always',
    outputDir: '_video',
    use: {
        ...baseConfig.use,
        video: 'on',
    },
    projects,
});
