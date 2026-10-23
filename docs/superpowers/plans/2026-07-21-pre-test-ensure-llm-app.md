# pre-test 确保 LLM 应用资源（auto_LLM_server_real）

## 背景

接下来要开发的自动测试需要一个新的大模型应用 `auto_LLM_server_real`（Dify 平台，代理 `HTTP 172.16.53.199:3390`，源站 `HTTP 172.16.32.30:8080`，绑定策略模板 `auto_strategy_template`，轮询，WebSocket 开）。该应用目前在仓库中无任何声明，需要：

1. 资源声明 config 化（沿用刚统一的三段式结构）；
2. 测试前准备主路线每次运行确保其存在（存在即复用、不删不建保代理端口，与现有预备应用同策略）。

用户已确认决策：并入 pre-test 主路线；模板不存在则自动创建；config 只声明新应用，现有预备资源（prepared-state.ts）不动。

## 目标

- 新增 `config/business-setting/llm-application.config.json`，声明模板 `auto_strategy_template` 与应用 `auto_LLM_server_real`（表单字段与添加弹窗一一对应）。
- pre-test 主路线新增步骤：确保模板存在并启用 → 确保应用存在（创建时绑定模板）→ 开启应用防护。跑完后环境中两个应用就绪：`AI安全网关自动化测试应用`（现有）+ `auto_LLM_server_real`（新增）。
- Dify 仿真应用登录凭据（panyong@secsmart.com / zhangshirui@secsmart.com，密码均 1qaz!QAZ）记录到 gitignored 的 `login.env`，供后续接口发现/流量路线使用，不进 git。

## 范围

- 只做「确保存在 + 绑定 + 防护开启」；**不做**新应用的接口发现（`discoverAppInterfaces`）——等后续测试路线明确需要哪些接口时再开。
- 不迁移现有预备资源进新 config；不改 maf/。

## 方案

### 配置结构（三段式，无 testCases —— 纯资源声明）

```json
{
  "_docs": { "description": "...", "templates": "...", "apps": "..." },
  "metadata": { "module": "业务设置", "moduleKey": "business-setting", "feature": "llm-application", "placeholder": false },
  "data": {
    "templates": [ { "name": "auto_strategy_template", "desc": "..." } ],
    "apps": [ {
      "name": "auto_LLM_server_real", "templateName": "auto_strategy_template",
      "platform": "Dify",
      "proxy":  { "protocol": "HTTP", "host": "172.16.66.94", "port": 3390 },
      "target": { "protocol": "HTTP", "host": "172.16.32.30", "port": 8080 },
      "balance": "轮询", "websocketEnable": true,
      "advanced": { "host": "$http_host" },
      "protectionEnabled": true
    } ]
  }
}
```

### 执行流程（pre-test-setup.route.ts 在「启用策略模板」后插入）

for 模板 in data.templates：`addTemplate`（默认 recreate=false，同名跳过）→ 断言行存在 → `setTemplateEnabled(true)`
for 应用 in data.apps：`ensureAppWithForm`（新 ops，存在即复用）→ 断言卡片存在 → `setAppProtectionEnabled(true)`（按 protectionEnabled）

步骤沿用路线现有 `runStep` 包装（失败记日志继续），不阻塞既有预备资源步骤。

## 涉及文件

- 新：`demo-apps/aisecgw-demo/config/business-setting/llm-application.config.json`
- 新：`demo-apps/aisecgw-demo/modules/application/llm-application.config.ts`（类型 + 加载器 + 表单转换 + 代理 URL helper）
- 改：`demo-apps/aisecgw-demo/modules/application/app.ops.ts`（新增 `ensureAppWithForm`；`ensureAppForTemplate` 改为委托它，行为不变）
- 改：`demo-apps/aisecgw-demo/routes/pre-test/pre-test-setup.route.ts`（新增确保步骤，头部注释同步）
- 改（不入 git）：`login.env` 追加 Dify 账号

## 验收标准

1. `npx tsc --noEmit` 通过。
2. `npx playwright test pre-test-setup.spec --workers=1`（不加 --reporter=list）通过，日志含新模板/新应用的确保步骤。
3. 环境中 `auto_LLM_server_real` 应用卡片存在、绑定 `auto_strategy_template`、防护开启；重复运行幂等（复用不重建）。

## 回滚

新增文件直接删除；ops/route 改动 `git revert` 对应提交即可，不影响既有预备资源流程。
