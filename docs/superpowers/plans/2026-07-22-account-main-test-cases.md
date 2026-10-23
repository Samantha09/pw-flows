# 主体分析 → 账号主体 测试用例

## 背景

账号主体子路线目前只有脚手架占位（导航 + TODO）。用户要求完成主体分析菜单的测试用例编写，前置资源已就绪：

- pre-test 已确保 `auto_LLM_server_real` 应用（Dify，代理 `http://172.16.53.199:3390/`，绑定 `auto_strategy_template`，防护开启）。
- 两个 Dify 邮箱账号已记录在 login.env（`DIFY_LOGIN_USERNAME`/`_PASSWORD`、`DIFY_LOGIN_USERNAME_2`/`_PASSWORD_2`，密码均不入库）。

## 探查结论（事实依据，2026-07-22 实测）

页面探查（`account-main-discovery.spec.ts` + `logs/account-main-discovery.{json,png}`）：

- 「主体分析 → 账号主体」为单页：标题栏 + 「账号名称」筛选下拉 + 搜索输入框 + 搜索按钮 + 刷新/设置图标 + 表格。
- 表格列：账号名称 / 大模型应用 / 常用IP / 最近访问时间 / 30天内访问量 / 访问接口数 / 触发告警数 / 风险标签 / 风险等级 / 角色 / 操作（有横向滚动，DOM 中列头完整）。
- 无数据时显示「暂无数据」。

流量探查（`account-main-traffic-probe.spec.ts` + `logs/account-main-traffic-probe.json`）：

- 代理根路径跳转 Dify 控制台 `/signin`（邮箱 + 密码表单，placeholder「输入邮箱地址」「输入密码」）。
- 邮箱登录成功 → 落地 `/apps` 工作室页。
- **仅登录流量即可让账号出现在账号主体列表**（秒级出现），无需发送对话消息。

## 目标用例

| 用例 | 内容 |
| --- | --- |
| 页面结构冒烟 | 菜单导航 → 标题栏可见 + 搜索区可见 + 表格列头包含预期列序列 |
| Dify 登录流量产生账号主体 | 逐账号经代理邮箱登录 → 账号主体列表轮询出现该行，且「大模型应用」列为 `auto_LLM_server_real` |
| 按账号名称搜索过滤 | 搜索账号 1 → 命中行在且表格不出现账号 2 的行 |

设计说明：

- 账号主体是流量分析产物，**不产生需清理的数据**，cleanup 路线保持占位。
- 造流量幂等（重复登录无副作用），断言幂等（行已存在时仍通过）。
- 凭据不进 config：config 只声明账号名与 env 键名，密码由 route 运行时从 `process.env` 读。

## 涉及文件

- 改：`config/main-analysis/main-analysis.config.json`（占位升级：placeholder=false，data.appName/accounts/testCases 真实化）
- 改：`modules/main-analysis/account-main/account-main.page.ts`（真实页面实体：列头/行/单元格定位）
- 改：`modules/main-analysis/account-main/account-main.ops.ts`（结构断言 + 搜索 + 轮询 + Dify 登录流量）
- 改：`routes/main-analysis/account-main.route.ts`（config 驱动的三步编排）
- 不改：cleanup（保持占位）、main-analysis.route.ts（自动继承新子路线）、account-main.spec.ts（300s 足够）

## 验收标准

1. `npx tsc --noEmit` 通过。
2. `npx playwright test demo-apps/aisecgw-demo/routes/main-analysis/account-main.spec.ts --workers=1`（不加 --reporter=list）通过：两个账号均出现在账号主体列表且应用列正确、搜索过滤正确。
3. 重复运行幂等通过。

## 回滚

4 个文件改动 `git revert` 即可；探查 spec（discovery/traffic-probe）为独立只读资产，保留不影响路线。
