/**
 * scan-ops 公共类型定义。
 */

/** 页面定位器描述。 */
export interface ScanOpsPageLocator {
    /** 定位器名称，例如 pageHeading。 */
    name: string;
    /** Playwright 选择器。 */
    selector: string;
    /** 人类可读的描述。 */
    description?: string;
}

/** ops 函数描述。 */
export interface ScanOpsFunction {
    /** 函数名称，例如 searchByKeyword。 */
    name: string;
    /** 函数参数签名，例如 "page: Page, keyword: string"。 */
    parameters: string;
    /** 函数体，不含函数声明头。 */
    body: string;
}

/** scan-ops 单页面识别结果。 */
export interface ScanOpsResult {
    pageLocators: ScanOpsPageLocator[];
    opsFunctions: ScanOpsFunction[];
}

/** ruleForm profile 抽取的表单字段描述。 */
export interface ScanOpsFormField {
    /** 表单 label 文本（无 label 时为占位说明）。 */
    label: string;
    kind: 'input' | 'textarea' | 'select' | 'multiSelect' | 'radio' | 'checkbox' | 'switch' | 'inputNumber';
    /** DOM 元素 id（无则省略）。 */
    id?: string;
    /** 是否必填。 */
    required?: boolean;
    /** select/radio 可见选项文本（无法判断则省略）。 */
    options?: string[];
}

/** ruleForm profile 的识别结果（仅落 logs，不合并进代码）。 */
export interface ScanOpsFormResult {
    formFields: ScanOpsFormField[];
}
