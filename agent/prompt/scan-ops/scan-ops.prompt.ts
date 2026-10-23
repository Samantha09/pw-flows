import type { DomInfo } from '../../utils/dom-extractor';

/**
 * scan-ops 提示词 profile（页面类型化，用户 2026-07-22 定）：
 * - basic：默认，只识别基础元素（现状不变）；
 * - ruleTableCrud：策略规则表页，放开行操作/弹窗限制（仍不生成表单填写类 ops）；
 * - drawerCrud：抽屉打开态 DOM，识别抽屉内 添加按钮/规则表/行操作；
 * - ruleForm：添加规则弹窗 DOM，只抽取表单字段结构（formFields），不生成代码。
 */
export type ScanOpsProfile = 'basic' | 'ruleTableCrud' | 'drawerCrud' | 'ruleForm';

/**
 * 生成 scan-ops 使用的 prompt。
 * 要求 LLM 按 profile 识别页面元素，输出结构化 JSON。
 */
export function buildScanOpsPrompt(dom: DomInfo, className: string, profile: ScanOpsProfile = 'basic'): string {
    if (profile === 'ruleForm') {
        return buildRuleFormPrompt(dom);
    }
    if (profile === 'drawerCrud') {
        return buildDrawerCrudPrompt(dom, className);
    }
    return buildBasePrompt(dom, className, profile === 'ruleTableCrud' ? RULE_TABLE_CRUD_SECTION : '');
}

/** 基础 prompt（原 scan-ops 提示词，extraSection 追加在「要求」末尾）。 */
function buildBasePrompt(dom: DomInfo, className: string, extraSection: string): string {
    return `你是一名资深的 Playwright E2E 工程师。请根据下面的 DOM 摘要，识别页面中的基础元素，并输出结构化 JSON。

要求：
- 只关注当前页面内容区元素；忽略 isGlobalNav: true 的全局侧边栏/导航菜单。
- 只选择可见元素（visible: true）。禁止选择以下元素：
  - visible: false 的元素。
  - class 包含 ant-select-search__field 的隐藏 input（这是 Ant Select 组件内部搜索字段，不是页面关键字输入框）。
  - isMask: true 的遮罩层。
- Tab 选择器必须精确到当前 Tab 组：
  - 外层 Tab 直接使用 Tab 栏范围，可结合 tabBarContextClass，例如 ".ant-pro-page-container .ant-tabs-nav div[role=tab]:has-text(\"Tab 名称\")"；tabBarContextClass 仅作为辅助上下文，不要单独依赖它。
  - 内层 Tab 必须使用当前激活的 Tab 面板限定，例如 ".ant-tabs-tabpane-active .ant-tabs-nav div[role=tab]:has-text(\"子 Tab\")"；不要依赖页面级容器类，因为它不一定包裹所有内层 Tab 组。
  - 不要生成同时匹配多个 Tab 组的通配选择器。
- 抽屉内元素（isInDrawer: true）单独处理：
  - 如果按钮/链接会打开抽屉，函数名用 openXxxDrawer / openAdvancedSearch 等明确表示。
  - 不要把抽屉内操作和普通页面操作混在同一函数里。
- 搜索操作尽量合并：
  - 如果存在可见的关键字输入框和查询按钮，优先生成一个 searchByKeyword(page: Page, keyword: string)。
  - 函数体先 fill 再 click，例如：
    const p = new ${className}(page);
    await p.searchInput.fill(keyword);
    await p.searchButton.click();
  - 不要拆成 fillSearchKeyword + openCommonSearch。
- 选择器优先级：id > data-testid > aria-label > role+文本 > class，避免使用 XPath。
- 只生成最基础的定位器和 ops 函数，不要生成复杂表格行操作、弹窗处理、表单填写等。
- ops 函数一律不返回值（Promise<void>）：禁止 return 数据（行数/文本等读取需求用 pageLocators 表达，由调用方自行读取）。
- 集合类定位器（名称以 Rows/Items/List/Options/Links/Buttons 结尾）匹配多个元素，不要配 .first() 语义。
- pageLocators 中至少包含 pageHeading，可选 searchInput、searchButton、addButton、refreshButton、dataTable。
- opsFunctions 中的函数体必须使用页面实体类 **${className}**，例如：
  const p = new ${className}(page);
  await p.xxx.click();
- 禁止在函数体中使用其它类名，一律使用 ${className}。
- 只输出合法 JSON，不要 markdown 代码块包裹。
${extraSection}
输出 JSON Schema：
{
  "pageLocators": [
    { "name": "pageHeading", "selector": ".page-title", "description": "页面标题" }
  ],
  "opsFunctions": [
    {
      "name": "searchByKeyword",
      "parameters": "page: Page, keyword: string",
      "body": "const p = new ${className}(page);\\nawait p.searchInput.fill(keyword);\\nawait p.searchButton.click();"
    }
  ]
}

DOM 摘要（URL: ${dom.url}，标题: ${dom.title}）：
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`
`;
}

/** ruleTableCrud 追加段落：放开行操作/弹窗限制（仅本 profile）。 */
const RULE_TABLE_CRUD_SECTION = `
- 本页面为「策略规则表」页（profile=ruleTableCrud），上面的「不要生成复杂表格行操作、弹窗处理」限制解除，额外要求：
  - 识别规则表格的行内操作链接（设置/编辑/删除）与「添加」类按钮；
  - 优先生成以下 ops（选择器自行按 DOM 确定）：
    - openRowSettingsDrawer(page: Page, rowName: string)：用 ".ant-tabs-tabpane-active .ant-table-tbody tr" 按 hasText(rowName) 过滤出行，点击行内文本为「设置」的链接；
    - clickAddRule(page: Page)：点击「添加」按钮；
  - 行内操作可能因固定列渲染两份（一份被裁剪不可见），选择器需取可见那份（如按 data-row-key 跨表取或 .last()/.first() 选可见候选）；
  - 仍不要生成表单填写类 ops（表单结构由独立流程抽取）。
`;

/** drawerCrud prompt：抽屉打开态 DOM，识别抽屉内元素。 */
function buildDrawerCrudPrompt(dom: DomInfo, className: string): string {
    return `你是一名资深的 Playwright E2E 工程师。下面是一段「抽屉打开状态」的页面 DOM 摘要。请只识别**可见抽屉内**的元素，并输出结构化 JSON。

要求：
- 只关注可见抽屉（".ant-drawer-open .ant-drawer" 或 ".ant-drawer-right:not(.ant-drawer-hidden)"）内的元素，忽略抽屉外与全局导航；
- 识别：「添加」类按钮或链接（button 或 a 都要）、规则表格、表格行内操作链接（编辑/删除）、抽屉关闭按钮；
- 所有选择器必须限定在上述抽屉范围内；
- 函数名统一带 inDrawer 后缀，例如 clickAddRuleInDrawer、closeSettingsDrawer；
- opsFunctions 中的函数体必须使用页面实体类 **${className}**，禁止其它类名；
- 选择器优先级：id > data-testid > aria-label > role+文本 > class，避免 XPath；
- 不要生成表单填写类 ops；
- ops 函数一律不返回值（Promise<void>），禁止 return 数据；集合类定位器（名称以 Rows/Items/List/Options/Links/Buttons 结尾）不要配 .first() 语义。
- 只输出合法 JSON，不要 markdown 代码块包裹。

输出 JSON Schema：
{
  "pageLocators": [
    { "name": "settingsDrawer", "selector": ".ant-drawer-open .ant-drawer", "description": "设置抽屉" }
  ],
  "opsFunctions": [
    {
      "name": "clickAddRuleInDrawer",
      "parameters": "page: Page",
      "body": "const p = new ${className}(page);\\nawait p.addRuleButtonInDrawer.click();"
    }
  ]
}

DOM 摘要（URL: ${dom.url}，标题: ${dom.title}）：
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`
`;
}

/** ruleForm prompt：添加规则弹窗 DOM，只抽取表单字段结构（不生成代码）。 */
function buildRuleFormPrompt(dom: DomInfo): string {
    return `你是一名资深的 E2E 测试工程师。下面是一段「添加规则弹窗打开状态」的页面 DOM 摘要。请抽取可见弹窗内的表单字段结构，输出结构化 JSON。

要求：
- 只关注可见弹窗（".ant-modal-wrap:not(.ant-modal-hidden) .ant-modal"）内的表单项；
- 每个字段输出：
  - label：表单 label 文本；无 label 时用占位符说明（如「(无label) 规则类型」）；
  - kind：input / textarea / select / multiSelect / radio / checkbox / switch / inputNumber 之一；
  - id：输入控件的 DOM id（无则省略该键）；
  - required：label 带必填星标则为 true；
  - options：select/radio 的可见选项文本数组（DOM 中无法判断则省略该键）；
- 隐藏字段（如 id=ruleType/riskRuleId/templateId 的后端回填 input）也要输出，label 记为「(隐藏) <id>」；
- 只输出合法 JSON，不要 markdown 代码块包裹。

输出 JSON Schema：
{
  "formFields": [
    { "label": "规则名称", "kind": "input", "id": "ruleName", "required": true },
    { "label": "风险等级", "kind": "select", "id": "riskLevel", "options": ["低风险", "中风险", "高风险"] }
  ]
}

DOM 摘要（URL: ${dom.url}，标题: ${dom.title}）：
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`
`;
}
