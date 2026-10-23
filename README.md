# pw-flows — Playwright 流程驱动 E2E 框架

录制（codegen）驱动 + ops 单操作层 + routes 测试路线 + 自建单文件 HTML 报告（reporting/）。

## 目录约定

```
pw-flows/
  raw/                          # codegen 原始输出，留档备查，不直接跑（与 modules 同构分目录）
    commons/
      login.ts                   # 登录等公共操作
    application/
      application-add-delete.ts
    strategy-template/
      strategy-template-add.ts
  modules/                      # 整理版：可跑、可读、纳入执行，按业务菜单分；子 tab 再分子目录
    _shared/
      auth.ts                    # 登录（各模块共享前置）
    application/
      app.ops.ts                 # 单操作（可组合函数）：addApp / deleteAppIfExists
      app-lifecycle.spec.ts      # 单操作用例：添加应用 / 删除应用
    strategy-template/
      template.ops.ts            # 单操作：addTemplate / deleteTemplateIfExists / bindAppToTemplate
      basic-protection.ops.ts    # 单操作：enableBasicProtectionRisks / disableBasicProtection
      add-template.spec.ts       # 添加策略模板（模板级）
      account-security/          # 子 tab：账号安全
        protection-measure.spec.ts
      scanning-protection/       # 子 tab：扫描防护（待录）
      api-compliance/            # 子 tab：API合规（待录）
    traffic/
      traffic.ops.ts             # 流量制造：triggerAttackLabTraffic（驱动代理测试页）
    basic-protection.spec.ts     # （待录）
    access-control/
      access-control.ops.ts      # 单操作：基础访问控制规则 添加/启用/告警/删除
      basic-access-control.spec.ts
    data-masking.spec.ts         # （待录）
    security-audit.spec.ts       # （待录）
  routes/                        # 测试路线：组合 modules 的 ops，只写顺序不写细节
    main.route.ts                        # 主路线：登录→测试前准备→各模块子路线
    main.spec.ts                         # ↑ 单独运行壳
    main-cleanup.route.ts                # ↑ 成对清理
    main-cleanup.spec.ts                 # ↑ 清理单独运行壳
    pre-test/
      pre-test-setup.route.ts            # 测试前准备：登录→建应用→建模板
      pre-test-setup.spec.ts             # ↑ 单独运行壳
      pre-test-setup-cleanup.route.ts    # ↑ 成对清理：删应用→删模板
      pre-test-setup-cleanup.spec.ts     # ↑ 清理单独运行壳
    access-control/
      basic-access-control.route.ts          # 子路线逻辑（纯函数，不收集执行）
      basic-access-control.spec.ts           # 子路线单独运行壳
      basic-access-control-cleanup.route.ts  # 子路线成对清理
      basic-access-control-cleanup.spec.ts   # 清理单独运行壳
      access-control.spec.ts                 # 总路线（主路线）：登录→引用各子路线
      access-control-cleanup.spec.ts         # 总清理路线：登录→引用各子清理
    traffic-trigger/                 # 流量触发路线：配策略→发真实流量→验证命中
      basic-protection-attack.route.ts       # 通用攻击子路线（按 mock 反查风险项）+ 其余攻击汇总
      basic-protection-sql.route.ts          # SQL 注入子路线（委托通用路线，保留独立导出名）
      basic-protection-sql.spec.ts           # ↑ 单独运行壳
      basic-protection-attacks.spec.ts       # 其余 6 类攻击单独运行壳（按 attack kind 循环注册）
      basic-protection-sql-cleanup.route.ts  # 成对清理：关基础防护总开关（全部攻击子路线共用）
      basic-protection-sql-cleanup.spec.ts   # ↑ 清理单独运行壳
      basic-access-control.route.ts          # 子路线：建规则（阻断+告警）→Dify 仿真对话流量→问答日志拦截
      basic-access-control.spec.ts           # ↑ 单独运行壳
      basic-access-control-cleanup.route.ts  # ↑ 成对清理：删本路线规则（共享 e2e_ac_* 不删）
      basic-access-control-cleanup.spec.ts   # ↑ 清理单独运行壳
  playwright.recordings.config.ts
```

## 分层约定

- **ops（`modules/<域>/*.ops.ts`）**：单个原子操作，纯函数式（传 page + 参数），不带断言、不带 test——spec 和 routes 都调它，操作细节只有一份。创建类 ops **内置「先删同名再建」的幂等保证**（ops 层前置自愈，不算路线清理步骤；共享固定模板用 `addTemplate` 默认的同名跳过，别传 recreate）；
- **spec（`modules/**/*.spec.ts`）**：单操作的用例化封装（登录前置 + 断言 + 清理）；
- **route（`routes/**/*.route.ts`）**：子路线逻辑，纯函数（`test.step` 编排 ops），**不含 test() 声明**——总路线 import 复用，顺序只维护一份；
- **routes 的 spec（`routes/**/*.spec.ts`）**：子路线的单独运行壳，或引用多个子路线函数的总路线。
  ⚠️ 总路线**只能 import `.route.ts`**，import 别人的 `.spec.ts` 会把其中的 test 重复注册。固定资源的路线导出常量（如 `PREPARED_APP_NAME`）供后续路线复用。

## 路线与清理成对

- 每条测试路线 `X.route.ts` 都有一条对应的清理路线 `X-cleanup.route.ts`；**残留清理不写进测试路线**——路线异常中断或需重跑时，单独跑清理路线收尾；
- 清理路线只删本路线创建的资源（按固定名定位），共享固定资源（如 `e2e_ac_template`）不删；
- 总路线与总清理路线也成对（如 `access-control.spec.ts` ↔ `access-control-cleanup.spec.ts`）。

## 登录约定

- **主路线**（总路线、独立路线）显式执行 `login` 步骤；
- **子路线/子清理路线**只调 `ensureLoggedIn` 确认登录态——已登录直接过，未登录才补登录（不重复登录有效会话）。

## 录制（raw）

```bash
# 首次：手动登录一次，退出录制器时自动存登录态
npx playwright codegen --ignore-https-errors \
  --save-storage=.auth.json \
  "https://172.16.53.199:8441/apiAudit/index.html#/protectionSetting/strategyTemplate"

# 之后：带登录态直接录业务操作
npx playwright codegen --ignore-https-errors \
  --load-storage=.auth.json \
  "https://172.16.53.199:8441/apiAudit/index.html#/protectionSetting/strategyTemplate"
```

- 多页面场景（控制台 + 代理测试页）：录制中手动新开标签页即可，codegen 自动生成 `context.newPage()`。
- 录完把代码原样存 `raw/<模块>.ts`，**不修改**（留档对照）。

## 整理（raw → modules）

从 raw 拷到 `modules/<域>/<模块>.spec.ts` 时做四件事：

1. **选择器换稳定写法**：codegen 猜的 text 选择器能留则留，脆的（nth、长链）换成我们验证过的 class/结构定位（参考 `pages/` 现有页面对象的选择器）；
2. **登录收敛**：删掉录制里的登录步骤，改用 `LoginPage.loginIfNeeded`；
3. **断言代替肉眼**：每个关键动作后补 `expect`（回填值/行出现/请求 405 等）；
4. **头注释标明出处**：`原始录制：raw/<模块>.ts`，便于回溯。

整理版可以复用 `pages/` 页面对象——录制负责「发现流程」，页面对象负责「稳定执行」，不冲突。

## 运行

```bash
# 全部录制模块（必须显式带 BASE_URL，login.env 默认写死 66.94）
BASE_URL=https://172.16.53.199:8441 npx playwright test -c playwright.recordings.config.ts

# 单个模块 + 慢放演示
SLOWMO=500 BASE_URL=https://172.16.53.199:8441 npx playwright test \
  -c playwright.recordings.config.ts modules/strategy-template --headed
```

## 注意

- `.auth.json` 含会话 token，已 gitignore，定期过期后重录首次命令即可。
- 并发/突发流量（如僵尸账号规则）codegen 录不出来，整理版里用 `Promise.all` 手写。
