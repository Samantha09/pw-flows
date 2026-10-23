/**
 * Scout 脚本生成器：根据目标页面列表生成可独立运行的 TypeScript 侦察脚本。
 */
import * as path from 'path';
import type { PageInfo } from '../state';

export interface ScoutRunnerInput {
    baseUrl: string;
    username: string;
    password: string;
    ignoreHttpsErrors: boolean;
    outputRoot: string;
    projectRoot: string;
    targets: PageInfo[];
}

export function generateScoutRunnerScript(input: ScoutRunnerInput): string {
    const modulePath = path
        .relative(path.join(input.outputRoot, 'scout'), path.join(input.projectRoot, 'agent/scout/batch-scout'))
        .replace(/\\/g, '/');

    const configTargets = input.targets.map((t) => {
        const key = keyFromTarget(t);
        return {
            title: t.title,
            url: t.url,
            menuPath: t.menuPath,
            parentUrl: t.parentUrl,
            parentTitle: t.parentTitle,
            isTab: t.isTab,
            outputFile: `./${key}.dom.json`,
        };
    });

    return `// 由 Agent 自动生成：批量侦察脚本，运行后会写入 .dom.json 文件供 PageMiner 使用。
import { runBatchScout } from '${modulePath}';

runBatchScout({
  baseUrl: '${input.baseUrl}',
  username: process.env.LOGIN_USERNAME || '${escapeString(input.username)}',
  password: process.env.LOGIN_PASSWORD || '${escapeString(input.password)}',
  ignoreHttpsErrors: ${input.ignoreHttpsErrors},
  targets: ${JSON.stringify(configTargets, null, 2)},
});
`;
}

export function keyFromTarget(target: PageInfo): string {
    const fromUrl = target.url.match(/#\/?([^/?#]+)$/)?.[1] ?? '';
    return (fromUrl || target.title).replace(/[^a-zA-Z0-9一-龥]/g, '_');
}

function escapeString(s: string): string {
    return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n');
}
