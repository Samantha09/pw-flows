# 经验教训索引（docs/lessons）

每条教训都是实跑翻车后的实证沉淀，写新用例/新探针前先扫一遍相关篇目。
新文档按「模块/主题 + 实证日期 + 正确做法」格式补充，并回本文件登记一行。

## 方法论（跨模块通用，先读）

- [form-discovery-methodology.md](form-discovery-methodology.md) — 表单结构发现探针方法论：
  dump 三件套（可见性+可编辑性+选项 class 并集）、回放门（config 必过「填写→提交→删除」30s 探针）、
  3 次失败升 codegen、降级条款
- [antd-select-dropdown-handling.md](antd-select-dropdown-handling.md) — antd/antd-vue 下拉七条：
  选项 class 双形态并集、收起只点弹窗标题区（禁用 Escape）、TreeSelect 点复选框、级联整体重试、
  隐藏 form-item 可见性过滤、有 id 用 id

## Agent 开发（按模块查）

- [agent-subprocess-management.md](agent-subprocess-management.md) — 子进程管理两个实证坑：
  exec/close 事件被逃逸孙进程吊住（用 exit 事件 + 硬兜底 settle + 增量缓冲）、
  macOS kill(-pid) 进程组杀除 ESRCH 不可靠（pgrep 递归杀树）、信号终止勿报退出码 0、
  沙箱 lexical 校验先于 realpath
- [ink-tui-playwright-pitfalls.md](ink-tui-playwright-pitfalls.md) — ink TUI 接入测试链路五个坑：
  yoga-layout TLA 只能 dynamic import、Playwright 链路禁 JSX（createElement 替代）、
  waitUntilExit 自发 resolve 要自有退出 promise、useInput 测试要点（ref 草稿/去 ANSI/\u0008）、
  LangGraph 流式过滤用 checkpoint_ns 首段
- [langgraph-error-self-repair.md](langgraph-error-self-repair.md) — 错误自愈回环六个实证坑：
  模型流中途抛错零事件（出错位置只能近似）、abort 回滚未完成节点产出（悬空 tool_call 无法端到端复现）、
  纯文本回答即收束（测试必须带 tool_calls 续图）、invoke 非流式/stream 才走流式（双 seam 埋点）、
  偶发端点行为别堆探针猜条件（埋结构化诊断等复现）、
  子图失败后 updateState 清 pending 任务致 resume 静默收束（自愈变吞错）
- [langgraph-channel-seeding-gap.md](langgraph-channel-seeding-gap.md) — 图通道播种缺口：字段只写 runner.state
  不进 ChatStateAnnotation/DOMAIN_STATE_KEYS 时节点永远读不到（测试全绿但运行时必失败）；
  单测断言图检查点 channel_values 而非内存对象
- [deepseek-gateway-tail-message.md](deepseek-gateway-tail-message.md) — DeepSeek 公司网关 400 根因：
  请求不得以 assistant/tool_result 结尾（报错文案是「reasoning_content 必须回传」但补了也 400）、
  出网前 sealRequestTail 封尾（合成 tool_result + 占位 user）、thinking 只在流式响应出现、
  线上捕获 SDK body 形状作决定性证据

## 模块实证（按模块查）

- [account-security-trigger-cases.md](account-security-trigger-cases.md) — 账号安全触发类：
  越权只认真实已发现接口、接口配置按应用分组、interfaceIndex 分配不同接口、
  非 API 类 6 风险单条流量无法触发（基线/阈值）、审计只记 200/阻断、
  Dify 登录需完整浏览器头、审计断言按方法路径精确归属、撞库已 skip
- [api-compliance-plain-password-rule.md](api-compliance-plain-password-rule.md) — API合规 明文密码规则：
  清理再建防重名、key diff 断言新行、审计轮询与超时
- [api-compliance-builtin-template-rule-forms.md](api-compliance-builtin-template-rule-forms.md) — API合规 12 内置模板：
  无文案校验失败靠 dump 表单当前值定位、敏感数据标签=分类 select+TreeSelect 组合、
  审计按「应用+方法路径+秒级时间窗」精确归属、开关后等 2s 再发流量
- [data-security-crud-rule-forms.md](data-security-crud-rule-forms.md) — 数据脱敏/泄露 CRUD：
  固定列副本行数翻倍按 data-row-key 去重、label 定位撞同文 radio（有 id 用 id）、
  级联树重渲染吞点击要整体重试、同 tab 不同行弹窗字段可以不同（逐行探）
- [data-security-leakage-trigger-case.md](data-security-leakage-trigger-case.md) — 数据泄露 trigger：
  三个风险行（API响应内容敏感数据泄露、文档敏感数据泄露、OCR图片敏感数据泄露检测）均按 trigger 执行但不 skip，
  当前环境均未命中风险告警/审计，路线整体失败；数据脱敏 trigger 已跑通
- [basic-access-control-conditions.md](basic-access-control-conditions.md) — 基本访问控制条件表单实证
- [scan-ops-template-detail-tab.md](scan-ops-template-detail-tab.md) — scan-ops 模板详情页 tab 导航改造：
  tab 漂移修复、详情页扫描手法
- [scanning-protection-trigger-cases.md](scanning-protection-trigger-cases.md) — 扫描防护触发类：
  fake 账号登录返回 400 不被识别为登录失败，密码暴破/用户名暴破等登录类风险暂无法自动化触发
