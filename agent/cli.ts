/**
 * Agent CLI 统一入口。
 * 通过封装各个 Playwright spec，提供 init/record/generate/pipeline 等命令。
 */
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Command, OptionValues } from 'commander';
import { loadDotEnv } from './utils/env';
import { resolveChatSpawn } from './utils/chat-launcher';

interface RunOptions extends OptionValues {
    target?: string;
    menuPath?: string;
    featureSlug?: string;
    pageSlug?: string;
    pageTitle?: string;
    demoRoot?: string;
    headed?: boolean;
    debug?: boolean;
    workers?: string;
    config?: string;
    envFile?: string;
    agentEnvFile?: string;
    module?: string;
    mode?: string;
    llmProvider?: string;
    goal?: string;
    maxHops?: string;
    autoApprove?: boolean;
    plain?: boolean;
    headless?: boolean;
}

const COMMANDS: Record<string, string> = {
    init: 'agent/scaffold-demo.spec.ts',
    'scan-ops': 'agent/recorder/scan-ops.spec.ts',
    record: 'agent/recorder/explore-page.spec.ts',
    'record:manual': 'agent/recorder/manual-record-page.spec.ts',
    'generate:target': 'agent/recorder/generate-target-from-dom.spec.ts',
    'generate:entity': 'agent/recorder/generate-entity-from-raw.spec.ts',
    'generate:spec': 'agent/recorder/generate-spec-from-entity.spec.ts',
    'generate:route': 'agent/recorder/generate-route-and-config.spec.ts',
};

const PIPELINE = ['record', 'generate:target', 'generate:entity', 'generate:spec', 'generate:route'];

/** 加载环境变量文件。 */
function loadEnvFiles(options: RunOptions): void {
    const envFile = options.envFile || 'login.env';
    const agentEnvFile = options.agentEnvFile || 'agent.env';

    if (!fs.existsSync(envFile)) {
        throw new Error(`未找到登录环境文件：${envFile}，请参照 login.env.example 创建`);
    }
    loadDotEnv(envFile);

    if (fs.existsSync(agentEnvFile)) {
        loadDotEnv(agentEnvFile);
    }
}

/** 把 CLI 选项转换为环境变量。 */
function buildEnv(options: RunOptions): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env };

    if (options.target) {
        env.AGENT_TARGET = options.target;
        env.AGENT_SCAN_TARGET = options.target;
    }
    if (options.menuPath) env.AGENT_MENU_PATH = options.menuPath;
    if (options.featureSlug) env.AGENT_FEATURE_SLUG = options.featureSlug;
    if (options.pageSlug) env.AGENT_PAGE_SLUG = options.pageSlug;
    if (options.pageTitle) env.AGENT_PAGE_TITLE = options.pageTitle;
    if (options.demoRoot) env.AGENT_DEMO_ROOT = options.demoRoot;
    if (options.debug) env.DEBUG = 'true';

    if (options.plain) env.AGENT_CHAT_UI = 'plain';
    if (options.envFile) env.ENV_FILE = options.envFile;
    if (options.agentEnvFile) env.AGENT_ENV_FILE = options.agentEnvFile;

    // scan-ops 专用
    if (options.module) env.AGENT_SCAN_MODULE = options.module;
    if (options.mode) env.AGENT_SCAN_MODE = options.mode;
    if (options.llmProvider) env.AGENT_LLM_PROVIDER = options.llmProvider;

    // chat 子命令
    if (options.autoApprove) env.AGENT_CHAT_AUTO_APPROVE = 'true';
    if (options.maxHops) env.AGENT_CHAT_MAX_HOPS = options.maxHops;

    return env;
}

/** 运行单个 Playwright spec。 */
function runSpec(specPath: string, options: RunOptions): Promise<number> {
    return new Promise((resolve) => {
        const args = ['playwright', 'test', specPath, '--reporter=list'];
        const workers = options.workers ?? '1';
        args.push('--workers', workers);

        if (options.headed) args.push('--headed');
        if (options.config) args.push('-c', options.config);

        console.log(`[agent] 运行：npx ${args.join(' ')}`);

        const child = spawn('npx', args, {
            cwd: process.cwd(),
            stdio: 'inherit',
            env: buildEnv(options),
        });

        child.on('close', (code) => {
            resolve(code ?? 1);
        });

        child.on('error', (error) => {
            console.error(`[agent] 启动失败：${error.message}`);
            resolve(1);
        });
    });
}

/**
 * 启动对话式 Agent（spawn chat 入口，继承 stdin/stdout）。
 * 有 --goal 走批量入口 batch.ts（单轮执行后按退出码结束）；否则走交互入口 main.ts（REPL/TUI）。
 */
function runChat(options: RunOptions): Promise<number> {
    return new Promise((resolve) => {
        const plan = resolveChatSpawn({ goal: options.goal, headless: options.headless });
        console.log(`[agent] 启动对话式 Agent：npx tsx ${plan.script}`);

        const child = spawn('npx', ['tsx', plan.script], {
            cwd: process.cwd(),
            stdio: 'inherit',
            // extraEnv 后合并：批量契约变量（AGENT_CHAT_GOAL/AGENT_CHAT_HEADLESS）覆盖 buildEnv 同名字段
            env: { ...buildEnv(options), ...plan.extraEnv },
        });

        child.on('close', (code) => {
            resolve(code ?? 1);
        });

        child.on('error', (error) => {
            console.error(`[agent] 启动失败：${error.message}`);
            resolve(1);
        });
    });
}

/** 运行 pipeline：按顺序执行多个 spec，任一失败即停。 */
async function runPipeline(options: RunOptions): Promise<number> {
    for (const command of PIPELINE) {
        const specPath = COMMANDS[command];
        if (!specPath) {
            console.error(`[agent] 未知 pipeline 步骤：${command}`);
            return 1;
        }
        const code = await runSpec(specPath, options);
        if (code !== 0) {
            console.error(`[agent] 步骤「${command}」失败，pipeline 中断`);
            return code;
        }
    }
    console.log('[agent] pipeline 执行完成');
    return 0;
}

/** 注册通用选项。 */
function addCommonOptions(command: Command): Command {
    return command
        .option('-t, --target <slug>', 'target slug，对应 AGENT_TARGET')
        .option('--menu-path <path>', '菜单路径，对应 AGENT_MENU_PATH')
        .option('--feature-slug <slug>', 'feature slug，对应 AGENT_FEATURE_SLUG')
        .option('--page-slug <slug>', 'page slug，对应 AGENT_PAGE_SLUG')
        .option('--page-title <title>', '页面标题，对应 AGENT_PAGE_TITLE')
        .option('--demo-root <path>', 'demo 输出根目录，默认 .agent-output/demo（隐藏运行时目录）')
        .option('--headed', '以 headed 模式运行浏览器')
        .option('--debug', '开启调试模式')
        .option('--workers <n>', 'Playwright workers 数量，默认 1')
        .option('-c, --config <path>', 'Playwright 配置文件路径')
        .option('--env-file <path>', '登录环境文件，默认 login.env')
        .option('--agent-env-file <path>', 'Agent 环境文件，默认 agent.env');
}

/** 注册 scan-ops 专用选项。 */
function addScanOpsOptions(command: Command): Command {
    return addCommonOptions(command)
        .option('--module <key>', '只扫描指定模块')
        .option('--mode <llm|rule>', '识别模式，默认 rule（确定性脚本；llm 产物需人工 review）')
        .option('--llm-provider <claude|kimi|deepseek_company>', 'LLM Provider，默认 kimi');
}

async function main(): Promise<void> {
    const program = new Command();

    program
        .name('pw-flows-agent')
        .description('pw-flows Agent CLI：统一入口，封装常用 Playwright spec')
        .version('1.0.0');

    addCommonOptions(
        program
            .command('init')
            .description('初始化 demo 项目骨架（运行 agent/scaffold-demo.spec.ts）')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runSpec(COMMANDS.init, options);
        process.exit(code);
    });

    addScanOpsOptions(
        program
            .command('scan-ops')
            .description('轻量扫描页面并补充基础 ops（默认 LLM 模式，可 --mode rule 降级）')
    ).action(async (options: RunOptions) => {
        if (options.module && options.target) {
            console.error('[agent] --module 与 --target 不能同时指定');
            process.exit(1);
        }

        loadEnvFiles(options);
        const code = await runSpec(COMMANDS['scan-ops'], options);
        process.exit(code);
    });

    addCommonOptions(
        program
            .command('record')
            .description('自动探索并录制目标页面（运行 agent/recorder/explore-page.spec.ts）')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runSpec(COMMANDS.record, options);
        process.exit(code);
    });

    addCommonOptions(
        program
            .command('record:manual')
            .description('打开目标页面，由用户手动操作录制（运行 agent/recorder/manual-record-page.spec.ts）')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runSpec(COMMANDS['record:manual'], options);
        process.exit(code);
    });

    addCommonOptions(
        program
            .command('generate:target')
            .description('从 DOM 快照生成 target 配置（运行 agent/recorder/generate-target-from-dom.spec.ts）')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runSpec(COMMANDS['generate:target'], options);
        process.exit(code);
    });

    addCommonOptions(
        program
            .command('generate:entity')
            .description('从 raw 录制生成 page entity（运行 agent/recorder/generate-entity-from-raw.spec.ts）')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runSpec(COMMANDS['generate:entity'], options);
        process.exit(code);
    });

    addCommonOptions(
        program
            .command('generate:spec')
            .description('从 page entity 生成 spec（运行 agent/recorder/generate-spec-from-entity.spec.ts）')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runSpec(COMMANDS['generate:spec'], options);
        process.exit(code);
    });

    addCommonOptions(
        program
            .command('generate:route')
            .description('生成 route 与 config（运行 agent/recorder/generate-route-and-config.spec.ts）')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runSpec(COMMANDS['generate:route'], options);
        process.exit(code);
    });

    addCommonOptions(
        program
            .command('chat')
            .description('进入对话式 Agent：LLM 通过工具操作真实站点（REPL，运行 agent/chat/main.ts；--goal 走批量入口 batch.ts）')
            .option('--auto-approve', '免确认破坏性工具（谨慎使用，默认需逐条 y/n 确认）')
            .option('--max-hops <n>', '单轮工具调用上限，默认 25（批量模式默认 100）')
            .option('--plain', '走旧行式 REPL（非 TTY 环境自动生效，无需显式指定）')
            .option('--goal <text>', '批量模式测试目标：设定后走 batch.ts 入口，单轮执行输出终态报告并退出（对应 AGENT_CHAT_GOAL）')
            .option('--headless', '无头模式运行浏览器（批量模式默认无头）')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runChat(options);
        process.exit(code);
    });

    addCommonOptions(
        program
            .command('pipeline')
            .description('按顺序执行 record → generate:target → generate:entity → generate:spec → generate:route')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runPipeline(options);
        process.exit(code);
    });

    await program.parseAsync(process.argv);
}

main().catch((error) => {
    console.error(`[agent] 错误：${error.message}`);
    process.exit(1);
});
