# API合规 明文密码规则创建经验教训

## 背景

为 `demo-apps/aisecgw-demo` 的「API合规」策略模板补充 明文密码 等内置模板的规则创建与命中测试。
涉及文件：

- `demo-apps/aisecgw-demo/modules/protection-setting/inner-api-compliance-testing/inner-api-compliance-testing.page.ts`
- `demo-apps/aisecgw-demo/modules/protection-setting/inner-api-compliance-testing/inner-api-compliance-testing.ops.ts`
- `demo-apps/aisecgw-demo/routes/protection-setting/inner-api-compliance-testing.route.ts`

## 当前结果

- ✅ 明文密码规则可以稳定创建并保存。
- ✅ 子路线开始时会先清理对应模板的已有规则，再新建。
- ✅ 新建规则按 `data-row-key` 精确删除，避免残留。
- ✅ 命中日志未出现时最多等待 5 秒，未查到即视为未触发，不阻断路线。

## 关键教训

### 1. antd 多选下拉未收起时点击提交，会误点页面其它元素

明文密码弹窗的「密码检查位置」是 antd 多选下拉。如果勾选选项后没有显式收起下拉，直接去点 `.ant-modal-footer` 里的「确定」按钮，Playwright 的点击会被下拉 overlay 拦截或偏移，结果经常点到页面右上角的用户名菜单，导致规则没有真正保存。

**正确做法：**

1. 勾选完选项后，先点击弹窗标题区（`.ant-modal-header` / `.ant-modal-title`）或弹窗内容区中立位置收起下拉。
2. 等待下拉隐藏（`ant-select-dropdown-hidden`）后再点提交按钮。

代码示例：

```typescript
// 点弹窗标题区域收起下拉，避免遮挡提交按钮
await modal
    .locator('.ant-modal-header, .ant-modal-title')
    .first()
    .click({ timeout: ACTION_TIMEOUT })
    .catch(() => undefined);
await expect(dropdown)
    .toBeHidden({ timeout: DROPDOWN_CLOSE_TIMEOUT })
    .catch(() => undefined);

await this.submitModal(modal);
```

### 2. 多选下拉选项在重渲染后容易 locator 错位

用 Playwright locator 直接匹配 `.ant-select-dropdown-menu-item` 并 `option.click()`，有时会因为 antd 下拉重渲染导致点错选项（例如想选「请求体」，结果选成了「请求头」）。

**正确做法：** 用 `page.evaluate` 按精确文本点击选项，并在选择框中验证已选标签是否出现。

代码示例：

```typescript
for (const location of locations) {
    await this.page.evaluate(
        ({ loc }) => {
            const d = document.querySelector('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
            if (!d) return;
            const items = Array.from(
                d.querySelectorAll('.ant-select-dropdown-menu-item, .ant-select-item-option')
            );
            const item = items.find((el) => el.textContent?.trim() === loc);
            if (item) (item as HTMLElement).click();
        },
        { loc: location }
    );

    await expect
        .poll(async () => (await select.innerText().catch(() => '')).includes(location), {
            timeout: ASSERT_TIMEOUT,
            intervals: [200],
        })
        .toBe(true);
}
```

### 3. 抽屉操作不能用顶层表格的加载状态

打开规则抽屉后，如果删除/创建规则时仍然调用 `waitForTableLoaded()`（等待 `.ant-tabs-tabpane-active .page-risk-strategy` 里的 spin 消失），在抽屉覆盖或某些渲染状态下会超时卡住。

**正确做法：** 抽屉内操作使用 `waitForDrawerLoaded()`，等待 `.ant-drawer-right` 里的 `ant-spin-spinning` 消失。

```typescript
async waitForDrawerLoaded() {
    await expect(this.drawerRoot().locator('.ant-spin-spinning')).toHaveCount(0, {
        timeout: TABLE_LOAD_TIMEOUT,
    });
}
```

### 4. 子路线开始时应先清理旧规则

测试用例创建规则后，如果中途失败或清理不到位，下次运行会残留旧规则，导致：

- 规则数断言不准；
- 命中流量命中了旧规则，新规则是否生效无法验证；
- 环境越来越脏。

**正确做法：** 每个子路线在「新建规则」步骤前，先清空该模板抽屉里的所有已有规则，确保每次都在干净环境下测试。

### 5. 按规则内容文本删除不可靠，应按 data-row-key

明文密码抽屉的行文本只显示「密码检查位置：请求头/请求体...」等，没有唯一标识。如果创建时选错了检查位置，或默认规则与新建规则文本相同，按文本删除可能删错或删不掉。

**正确做法：** 创建规则前后分别读取 `drawerRuleKeys()`，取差集得到新建规则的 `data-row-key`，清理时按 key 精确删除。

```typescript
const beforeKeys = await apiPage.drawerRuleKeys();
await apiPage.createPlainPasswordRule(locations);
const afterKeys = await apiPage.drawerRuleKeys();
const newKey = afterKeys.find((k) => !beforeKeys.includes(k));
```

### 6. 命中日志未出现时不应长时间阻塞

`SecurityAuditPage.expectActionRecordInAllLogs` 默认轮询 120 秒。对于 API合规 这类「命中失败仅记录、不阻断」的试点模板，长时间等待会严重拖慢路线。

**正确做法：** 给 API合规 命中校验传入 `{ timeout: 5_000 }`，最多等 5 秒，没查到就当没触发。

```typescript
const rowText = await new SecurityAuditPage(page).expectActionRecordInAllLogs(
    appName,
    result.sendTime,
    auditMarkers,
    { timeout: 5_000 }
);
```

## 结论

写模态框内 antd 表单的自动化时，必须注意下拉 overlay 对点击的干扰；
涉及抽屉的规则 CRUD，要用抽屉自己的加载状态，并用稳定的 `data-row-key` 做删除锚点；
子路线应保持自包含，开始先清理、结束再清理，避免测试间互相污染。
