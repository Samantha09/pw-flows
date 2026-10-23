# Token Gateway 冒烟测试设计

> 目标模块：`模型供应商`、`网关实例`、`虚拟令牌`  
> 输入：`AI安全网关_需求包_V1.0.xlsx`  > 用途：明天开会讲解，聚焦核心业务主线，去除无意义的纯前端/Tab 操作用例。  > 环境：当前产品前端尚未完成真实联调，先基于本地 HTML 原型设计骨架，后端接口就绪后复用同一结构。

---

## 1. 业务主线（基于需求包）

AI 安全网关要让客户端成功调用大模型，必须形成一条完整链路：

```text
模型供应商（上游） → 网关实例（代理入口） → 虚拟令牌（客户端凭据）
```

对应需求包中的关系：

| 关系 | 需求编号 | 说明 |
|------|---------|------|
| 供应商 → 实例 | REQ-GW-002 / REQ-GW-009 | 实例创建时必须选择已启用供应商 |
| 供应商 → 令牌 | REQ-LINK-001 / REQ-TOKEN-002 | 令牌创建时必须从已启用供应商选择 |
| 供应商禁用影响 | REQ-LINK-002 / REQ-LINK-003 | 已创建令牌/实例保留快照，新建时不可选 |

因此冒烟测试不能只看单个模块，而要验证**这条上下游链路能否跑通**。

---

## 2. 设计原则

- **只保留有业务意义的操作**：创建、配置、关联、验证上下游影响、清理。
- **不验证 Tab 切换、视图切换、搜索框存在等纯 UI 行为**。
- **用例之间形成最小闭环**：创建的数据必须被清理。
- **失败即止步**：任一主步骤失败，后续步骤不再继续。
- **用例编号化**：每个 `test.step` 和文档中的用例均带编号（`TC-MP-xxx`、`TC-GI-xxx`、`TC-VT-xxx`），方便搜索和追溯。

---

## 3. 模型供应商 冒烟主线

### 核心链路

```text
TC-MP-001 进入页面
    ↓
TC-MP-002 新建供应商（名称/类型/Base URL）
    ↓
TC-MP-003 按名称搜索供应商
    ↓
TC-MP-004 测试连接
    ↓
TC-MP-005 添加 API Key
    ↓
TC-MP-006 API Key 脱敏展示
    ↓
TC-MP-007 API Key 别名重复校验
    ↓
TC-MP-008 API Key 实际调用验证有效
    ↓
TC-MP-009 删除 API Key
    ↓
TC-MP-010 API Key 实际调用验证失效
    ↓
TC-MP-011 供应商名称重复校验
    ↓
TC-MP-012 供应商名称特殊字符校验
    ↓
TC-MP-013 供应商名称长度限制校验
    ↓
TC-MP-014 Base URL 格式非法校验
    ↓
TC-MP-015 启用/禁用按钮切换
    ↓
TC-MP-016 删除供应商
```

### 伪代码

```ts
export async function runModelProviderSmokeRoute(page: Page) {
    await test.step('TC-MP-001 进入模型供应商页面', async () => {
        await navigateToModelProvider(page);
        await expect(pageTitle).toHaveText('模型供应商');
    });

    await test.step('TC-MP-002 新建模型供应商', async () => {
        await clickAddProvider(page);
        await fillProviderForm(page, {
            name: '冒烟测试供应商',
            type: 'openai',
            baseUrl: 'https://api.example.com/v1',
        });
        await saveProvider(page);
        await expect(providerList).toContainText('冒烟测试供应商');
    });

    await test.step('TC-MP-003 按名称搜索供应商', async () => {
        await searchProviderByName(page, '冒烟测试供应商');
        await expect(providerItems).toHaveCount(1);
    });

    await test.step('TC-MP-004 测试供应商连接', async () => {
        await selectProvider(page, '冒烟测试供应商');
        await clickTestConnection(page);
        await expect(page.locator('.ant-message-success')).toContainText('连接成功');
    });

    await test.step('TC-MP-005 添加 API Key', async () => {
        await addApiKey(page, { alias: '冒烟 Key', key: 'sk-smoke-test' });
        await saveProvider(page);
        await expect(apiKeyList).toContainText('冒烟 Key');
    });

    await test.step('TC-MP-006 API Key 脱敏展示', async () => {
        await expect(apiKeyList).toContainText('******');
    });

    await test.step('TC-MP-007 API Key 别名重复校验', async () => {
        await addApiKey(page, { alias: '冒烟 Key', key: 'sk-duplicate-test' });
        await saveProvider(page);
        await expect(page.locator('.ant-message-error')).toContainText('已存在');
    });

    await test.step('TC-MP-008 API Key 实际调用验证有效', async () => {
        await verifyApiKeyEffective(page, 'https://api.example.com/v1', 'sk-smoke-test');
    });

    await test.step('TC-MP-009 删除 API Key', async () => {
        await deleteApiKey(page, '冒烟 Key');
        await expect(apiKeyList).not.toContainText('冒烟 Key');
    });

    await test.step('TC-MP-010 API Key 实际调用验证失效', async () => {
        await verifyApiKeyInvalid(page, 'https://api.example.com/v1', 'sk-smoke-test');
    });

    await test.step('TC-MP-011 供应商名称重复校验', async () => {
        await clickAddProvider(page);
        await fillProviderForm(page, { name: '冒烟测试供应商', type: 'openai', baseUrl: 'https://api.duplicate.com/v1' });
        await saveProvider(page);
        await expect(page.locator('.ant-message-error')).toContainText('已存在');
    });

    await test.step('TC-MP-012 供应商名称特殊字符校验', async () => {
        await clickAddProvider(page);
        await fillProviderForm(page, { name: '@#$%', type: 'openai', baseUrl: 'https://api.special.com/v1' });
        await saveProvider(page);
        await expect(page.locator('.ant-message-error')).toContainText('非法字符');
    });

    await test.step('TC-MP-013 供应商名称长度限制校验', async () => {
        await clickAddProvider(page);
        await fillProviderForm(page, { name: '这是一个超过十五个字符长度的供应商名称', type: 'openai', baseUrl: 'https://api.length.com/v1' });
        await saveProvider(page);
        await expect(page.locator('.ant-message-error')).toContainText('15');
    });

    await test.step('TC-MP-014 Base URL 格式非法校验', async () => {
        await clickAddProvider(page);
        await fillProviderForm(page, { name: 'URL非法供应商', type: 'openai', baseUrl: 'not-a-valid-url' });
        await saveProvider(page);
        await expect(page.locator('.ant-message-error')).toContainText('URL');
    });

    await test.step('TC-MP-015 启用/禁用按钮切换', async () => {
        await toggleProviderEnable(page, '冒烟测试供应商');
        await expect(providerItemByName('冒烟测试供应商')).toContainText('已禁用');
    });

    await test.step('TC-MP-016 删除测试供应商', async () => {
        await deleteSelectedProvider(page);
        await expect(providerList).not.toContainText('冒烟测试供应商');
    });
}
```

### 需求覆盖

| 用例编号 | 需求编号 | 需求名称 | 覆盖内容 |
|---------|---------|---------|---------|
| TC-MP-001 | REQ-SUPP-001 | 供应商列表管理 | 进入页面 |
| TC-MP-002 | REQ-SUPP-002 | 供应商基础信息配置 | 新建供应商 |
| TC-MP-003 | REQ-SUPP-001 | 供应商列表管理 | 按名称搜索 |
| TC-MP-004 | REQ-SUPP-002 | 供应商基础信息配置 | 测试连接 |
| TC-MP-005 | REQ-SUPP-003 | 多 Key 池管理 | 添加 API Key |
| TC-MP-006 | REQ-SUPP-003 | 多 Key 池管理 | API Key 掩码展示 |
| TC-MP-007 | REQ-SUPP-003 | 多 Key 池管理 | Key 别名唯一性校验 |
| TC-MP-008 | REQ-SUPP-003 | 多 Key 池管理 | Key 实际调用验证有效 |
| TC-MP-009 | REQ-SUPP-003 | 多 Key 池管理 | 删除 API Key |
| TC-MP-010 | REQ-SUPP-003 | 多 Key 池管理 | Key 实际调用验证失效 |
| TC-MP-011 | REQ-SUPP-001 | 供应商列表管理 | 名称唯一性校验 |
| TC-MP-012 | REQ-SUPP-001 | 供应商列表管理 | 名称特殊字符校验 |
| TC-MP-013 | REQ-SUPP-001 | 供应商列表管理 | 名称长度限制校验 |
| TC-MP-014 | REQ-SUPP-002 | 供应商基础信息配置 | Base URL 格式校验 |
| TC-MP-015 | REQ-SUPP-004 | 供应商状态管理 | 启用/禁用按钮切换 |
| TC-MP-016 | REQ-SUPP-001 | 供应商列表管理 | 删除确认与清理 |

---

## 4. 网关实例 冒烟主线

### 核心链路

```text
TC-GI-001 进入页面
    ↓
TC-GI-002 新建实例（名称/IP/端口/关联供应商）
    ↓
TC-GI-003 按名称搜索实例
    ↓
TC-GI-004 验证关联供应商与协议标签
    ↓
TC-GI-005 编辑实例端口
    ↓
TC-GI-006 HTTPS 证书配置
    ↓
TC-GI-007 实例名称重复校验
    ↓
TC-GI-008 实例名称特殊字符校验
    ↓
TC-GI-009 代理地址重复校验
    ↓
TC-GI-010 端口超出范围校验
    ↓
TC-GI-011 启用/禁用按钮切换
    ↓
TC-GI-012 删除实例
```

### 伪代码

```ts
export async function runGatewayInstanceSmokeRoute(page: Page) {
    await test.step('TC-GI-001 进入网关实例页面', async () => {
        await navigateToGatewayInstance(page);
        await expect(pageTitle).toHaveText('网关实例');
    });

    await test.step('TC-GI-002 新建网关实例', async () => {
        await clickAddInstance(page);
        await fillInstanceForm(page, {
            name: '冒烟测试实例',
            proxyIp: '127.0.0.1',
            proxyPort: '8080',
            providers: ['冒烟测试供应商'], // REQ-GW-009
        });
        await saveInstance(page);
        await expect(instanceList).toContainText('冒烟测试实例');
    });

    await test.step('TC-GI-003 按名称搜索网关实例', async () => {
        await searchInstanceByName(page, '冒烟测试实例');
        await expect(instanceRows).toHaveCount(1);
    });

    await test.step('TC-GI-004 验证实例关联的供应商与协议标签', async () => {
        // REQ-GW-009：协议类型标签由关联供应商自动映射
        await expect(instanceRowByName('冒烟测试实例')).toContainText('OpenAI');
        await expect(instanceRowByName('冒烟测试实例')).toContainText('冒烟测试供应商');
    });

    await test.step('TC-GI-005 编辑网关实例端口', async () => {
        await editInstance(page, '冒烟测试实例');
        await fillInstanceForm(page, { proxyPort: '8090' });
        await saveInstance(page);
        await expect(instanceRowByName('冒烟测试实例')).toContainText('8090');
    });

    await test.step('TC-GI-006 HTTPS 证书配置', async () => {
        // 编辑实例，开启 HTTPS 并上传证书
        await editInstance(page, '冒烟测试实例');
        await configureHttps(page, '/path/to/cert.pem');
        await saveInstance(page);
        await expect(instanceRowByName('冒烟测试实例')).toContainText('HTTPS');
    });

    await test.step('TC-GI-007 实例名称重复校验', async () => {
        // 使用已存在实例名称保存，应提示“实例名称已存在”
        await clickAddInstance(page);
        await fillInstanceForm(page, { name: '冒烟测试实例', proxyIp: '127.0.0.1', proxyPort: '9000' });
        await saveInstance(page);
        await expect(page.locator('.ant-message-error')).toContainText('已存在');
    });

    await test.step('TC-GI-008 实例名称特殊字符校验', async () => {
        // 名称包含 @#$% 等不允许字符，应提示“名称包含非法字符”
        await clickAddInstance(page);
        await fillInstanceForm(page, { name: '@#$%', proxyIp: '127.0.0.1', proxyPort: '9001' });
        await saveInstance(page);
        await expect(page.locator('.ant-message-error')).toContainText('非法字符');
    });

    await test.step('TC-GI-009 代理地址重复校验', async () => {
        // 使用已存在 IP+端口保存，应提示“代理地址已存在”
        await clickAddInstance(page);
        await fillInstanceForm(page, { name: '地址重复实例', proxyIp: '127.0.0.1', proxyPort: '8090' });
        await saveInstance(page);
        await expect(page.locator('.ant-message-error')).toContainText('已存在');
    });

    await test.step('TC-GI-010 端口超出范围校验', async () => {
        // 端口填 70000，应提示“端口范围为 1-65535”
        await clickAddInstance(page);
        await fillInstanceForm(page, { name: '端口非法实例', proxyIp: '127.0.0.1', proxyPort: '70000' });
        await saveInstance(page);
        await expect(page.locator('.ant-message-error')).toContainText('端口');
    });

    await test.step('TC-GI-011 启用/禁用按钮切换', async () => {
        // 点击实例行启用开关，验证状态切换
        await toggleInstanceEnable(page, '冒烟测试实例');
        await expect(instanceRowByName('冒烟测试实例')).toContainText('已禁用');
    });

    await test.step('TC-GI-012 删除测试实例', async () => {
        await deleteInstance(page, '冒烟测试实例');
        await expect(instanceRowByName('冒烟测试实例')).toHaveCount(0);
    });
}
```

### 需求覆盖

| 用例编号 | 需求编号 | 需求名称 | 覆盖内容 |
|---------|---------|---------|---------|
| TC-GI-001 | REQ-GW-001 | 实例列表管理 | 进入页面 |
| TC-GI-002 | REQ-GW-002 | 实例创建 | 新建实例、关联供应商 |
| TC-GI-003 | REQ-GW-001 | 实例列表管理 | 按名称搜索 |
| TC-GI-004 | REQ-GW-009 | 实例与模型供应商关联 | 验证协议标签、供应商名称展示 |
| TC-GI-005 | REQ-GW-003 | 实例编辑 | 编辑端口 |
| TC-GI-006 | REQ-GW-008 | 实例安全配置 | HTTPS 证书配置 |
| TC-GI-007 | REQ-GW-002 | 实例创建 | 名称全局唯一性校验 |
| TC-GI-008 | REQ-GW-002 | 实例创建 | 名称特殊字符校验 |
| TC-GI-009 | REQ-GW-007 | 代理地址唯一性约束 | IP+端口组合唯一性校验 |
| TC-GI-010 | REQ-GW-002 | 实例创建 | 有效端口号格式校验 |
| TC-GI-011 | REQ-GW-004 | 实例状态管理 | 启用/禁用按钮切换 |
| TC-GI-012 | REQ-GW-005 | 实例删除 | 删除确认、清理 |

---

## 5. 虚拟令牌 冒烟主线

### 核心链路

```text
TC-VT-001 进入页面
    ↓
TC-VT-002 新建令牌（名称/供应商/Key/限额/并发）
    ↓
TC-VT-003 验证令牌列表字段
    ↓
TC-VT-004 令牌名称重复校验
    ↓
TC-VT-005 令牌名称特殊字符校验
    ↓
TC-VT-006 起止时间边界校验
    ↓
TC-VT-007 删除令牌
```

### 伪代码

```ts
export async function runVirtualTokenSmokeRoute(page: Page) {
    await test.step('TC-VT-001 进入虚拟令牌页面', async () => {
        await navigateToVirtualToken(page);
        await expect(pageTitle).toHaveText('虚拟令牌');
    });

    await test.step('TC-VT-002 新建虚拟令牌', async () => {
        await clickAddToken(page);
        await fillTokenForm(page, {
            name: '冒烟测试令牌',
            provider: '冒烟测试供应商',
            apiKey: '冒烟 Key',
            quota: 100000,
            concurrency: 10,
        });
        await saveToken(page);
        await expect(tokenList).toContainText('冒烟测试令牌');
    });

    await test.step('TC-VT-003 验证令牌列表字段', async () => {
        // REQ-TOKEN-003/004：列表展示名称、URL、Key、绑定状态、源供应商等
        const row = tokenRowByName('冒烟测试令牌');
        await expect(row).toContainText('冒烟测试供应商');
        await expect(row).toContainText('未绑定');
        await expect(row).toContainText('***'); // URL/API Key 掩码
    });

    await test.step('TC-VT-005 令牌名称重复校验', async () => {
        // 使用已存在令牌名称保存，应提示“令牌名称已存在”
        await clickAddToken(page);
        await fillTokenForm(page, {
            name: '冒烟测试令牌',
            provider: '冒烟测试供应商',
            apiKey: '冒烟 Key',
            quota: 100000,
            concurrency: 10,
        });
        await saveToken(page);
        await expect(page.locator('.ant-message-error')).toContainText('已存在');
    });

    await test.step('TC-VT-006 起止时间边界校验', async () => {
        // 结束时间早于开始时间，应提示“结束时间不得早于开始时间”
        await clickAddToken(page);
        await fillTokenForm(page, {
            name: '时间边界令牌',
            provider: '冒烟测试供应商',
            apiKey: '冒烟 Key',
            quota: 100000,
            concurrency: 10,
        });
        await page.locator('#token-form-start-time').fill('2030-01-01 00:00:00');
        await page.locator('#token-form-end-time').fill('2020-01-01 00:00:00');
        await saveToken(page);
        await expect(page.locator('.ant-message-error')).toContainText('结束时间');
    });

    await test.step('TC-VT-004 令牌名称重复校验', async () => {
        // 使用已存在令牌名称保存，应提示“令牌名称已存在”
        await clickAddToken(page);
        await fillTokenForm(page, {
            name: '冒烟测试令牌',
            provider: '冒烟测试供应商',
            apiKey: '冒烟 Key',
            quota: 100000,
            concurrency: 10,
        });
        await saveToken(page);
        await expect(page.locator('.ant-message-error')).toContainText('已存在');
    });

    await test.step('TC-VT-005 令牌名称特殊字符校验', async () => {
        // 名称包含 @#$% 等不允许字符，应提示“名称包含非法字符”
        await clickAddToken(page);
        await fillTokenForm(page, {
            name: '@#$%',
            provider: '冒烟测试供应商',
            apiKey: '冒烟 Key',
            quota: 100000,
            concurrency: 10,
        });
        await saveToken(page);
        await expect(page.locator('.ant-message-error')).toContainText('非法字符');
    });

    await test.step('TC-VT-006 起止时间边界校验', async () => {
        // 结束时间早于开始时间，应提示“结束时间不得早于开始时间”
        await clickAddToken(page);
        await fillTokenForm(page, {
            name: '时间边界令牌',
            provider: '冒烟测试供应商',
            apiKey: '冒烟 Key',
            quota: 100000,
            concurrency: 10,
        });
        await page.locator('#token-form-start-time').fill('2030-01-01 00:00:00');
        await page.locator('#token-form-end-time').fill('2020-01-01 00:00:00');
        await saveToken(page);
        await expect(page.locator('.ant-message-error')).toContainText('结束时间');
    });

    await test.step('TC-VT-007 删除测试令牌', async () => {
        await deleteToken(page, '冒烟测试令牌');
        await expect(tokenRowByName('冒烟测试令牌')).toHaveCount(0);
    });
}
```

### 需求覆盖

| 用例编号 | 需求编号 | 需求名称 | 覆盖内容 |
|---------|---------|---------|---------|
| TC-VT-001 | REQ-TOKEN-003 | 令牌列表与检索 | 进入页面 |
| TC-VT-002 | REQ-TOKEN-001/002 | 令牌创建流程/参数配置 | 新建令牌 |
| TC-VT-003 | REQ-TOKEN-003/004 | 令牌列表与检索/详情查看 | 列表字段、掩码、未绑定状态 |
| TC-VT-004 | REQ-TOKEN-001 | 令牌创建流程 | 名称唯一性校验 |
| TC-VT-005 | REQ-TOKEN-001 | 令牌创建流程 | 名称特殊字符校验 |
| TC-VT-006 | REQ-TOKEN-002 | 令牌参数配置 | 有效期时间边界校验 |
| TC-VT-007 | REQ-TOKEN-003 | 令牌列表与检索 | 删除后列表刷新 |

---

## 6. 跨模块衔接验证

### 6.1 完整上下游链路

```text
模型供应商（含 Key） → 网关实例（关联供应商） → 虚拟令牌（选择供应商+Key）
```

推荐执行顺序：

```text
1. 创建模型供应商 + API Key
2. 创建网关实例，关联该供应商
3. 创建虚拟令牌，选择该供应商和 Key
4. 验证：
   - 实例列表展示正确的供应商和协议标签
   - 令牌列表展示正确的源供应商和掩码信息
   - 令牌状态为“未绑定”
5. 清理：删除令牌 → 删除实例 → 删除供应商
```

### 6.2 供应商禁用影响（可选冒烟增强）

已单独抽取为 `routes/cross-module/cross-module-linkage.route.ts`，方便开会讲解。

```text
TC-LINK-001 创建模型供应商及 API Key
TC-LINK-002 创建网关实例并关联供应商
TC-LINK-003 创建虚拟令牌并选择供应商
TC-LINK-004 禁用模型供应商
TC-LINK-005 验证已创建网关实例仍可展示
TC-LINK-006 验证已创建虚拟令牌仍可展示
TC-LINK-007 验证新建网关实例时禁用供应商不可选
TC-LINK-008 验证新建虚拟令牌时禁用供应商不可选
TC-LINK-009 清理跨模块测试数据
```

对应需求：REQ-LINK-002、REQ-LINK-003。

---

## 7. 不纳入冒烟范围的内容

| 类型 | 说明 |
|------|------|
| Tab 切换/视图切换/搜索框存在 | 纯 UI 行为 |
| 健康检查周期配置 | 属于定时任务与策略测试 |
| 限流算法效果 | 属于性能/策略测试 |
| 网络超时与重试 | 属于稳定性/故障测试 |
| 令牌生效时间/词元耗尽/并发限流 | 属于详细功能测试 |
| HTTPS 证书有效性 | 属于安全/配置测试 |
| 审计日志完整性 | 属于合规测试 |
| 大量数据分页 | 属于性能/压力测试 |

说明：重复校验、格式校验、时间边界等属于冒烟测试中“保存能否被拒绝”的最小验证，已纳入 TC-MP-008/009/010、TC-GI-006/007/008、TC-VT-005/006，不再作为异常/边界测试排除。

---

## 8. 文件结构

```text
demo-apps/token-gw/
├── agent.config.json
├── data/
│   ├── model-providers.json
│   └── model-providers.types.ts
├── modules/
│   ├── _shared/
│   │   ├── auth.ts
│   │   └── login.page.ts
│   ├── model-provider/
│   │   ├── model-provider.page.ts
│   │   └── model-provider.ops.ts
│   ├── gateway-instance/
│   │   ├── gateway-instance.page.ts
│   │   └── gateway-instance.ops.ts
│   └── virtual-token/
│       ├── virtual-token.page.ts
│       └── virtual-token.ops.ts
└── routes/
│   ├── _shared/
│   │   ├── auth.ts
│   │   └── login.page.ts
│   ├── model-provider/
│   │   ├── model-provider.page.ts
│   │   └── model-provider.ops.ts
│   ├── gateway-instance/
│   │   ├── gateway-instance.page.ts
│   │   └── gateway-instance.ops.ts
│   └── virtual-token/
│       ├── virtual-token.page.ts
│       └── virtual-token.ops.ts
└── routes/
    ├── model-provider/
    │   ├── model-provider.route.ts
    │   └── model-provider.spec.ts
    ├── gateway-instance/
    │   ├── gateway-instance.route.ts
    │   └── gateway-instance.spec.ts
    ├── virtual-token/
    │   ├── virtual-token.route.ts
    │   └── virtual-token.spec.ts
    ├── cross-module/
    │   ├── cross-module-linkage.route.ts
    │   └── cross-module-linkage.spec.ts
    └── main.route.ts / main.spec.ts
```

## 10. 测试数据来源

模型供应商、网关实例、虚拟令牌的测试数据统一维护在 `data/` 目录：

```text
demo-apps/token-gw/data/
├── model-providers.json
├── gateway-instances.json
├── virtual-tokens.json
├── validation-config.json
└── test-data.types.ts
```

### model-providers.json

覆盖 7 个常见供应商：

| ID | 名称 | 类型 | Base URL |
|----|------|------|----------|
| openai | OpenAI | openai | https://api.openai.com/v1 |
| anthropic | Anthropic | anthropic | https://api.anthropic.com/v1 |
| moonshot | Moonshot-Kimi | moonshot | https://api.moonshot.cn/v1 |
| zhipu | Zhipu-GLM | zhipu | https://open.bigmodel.cn/api/paas/v4 |
| alibaba | Aliyun-Qwen | alibaba | https://dashscope.aliyuncs.com/compatible-mode/v1 |
| baidu | Baidu-Qianfan | baidu | https://qianfan.baidubce.com/v2 |
| deepseek | DeepSeek | deepseek | https://api.deepseek.com/v1 |

### gateway-instances.json

覆盖 3 个代理实例：OpenAI、Kimi、GLM，分别占用不同端口。

### virtual-tokens.json

覆盖 3 个虚拟令牌，与网关实例一一对应。

### validation-config.json

集中管理边界值、重复值、非法值以及合法输入规则，便于开会讲解和后续维护：

| 模块 | 配置项 | 说明 |
|------|--------|------|
| modelProvider | `nameRules` | 名称长度 1-15、允许字符正则、非法示例（含超长名称） |
| modelProvider | `baseUrlRules` | 允许 Scheme、非法 URL 示例 |
| modelProvider | `duplicateName` / `duplicateApiKeyAlias` | 重复校验使用的目标值 |
| gatewayInstance | `nameRules` / `proxyIpRules` / `proxyPortRules` | 名称、IP、端口的合法规则与非法示例 |
| gatewayInstance | `duplicateName` / `existingProxyIp` / `existingProxyPort` | 重复校验使用的目标值 |
| virtualToken | `nameRules` / `timeRules` | 名称规则、时间格式与非法时间示例 |
| virtualToken | `duplicateName` / `timeBoundaryStart` / `timeBoundaryEnd` | 重复名称与时间边界值 |

### 使用方式

测试路线中通过 JSON import 引用：

```ts
import modelProvidersFixture from '../../data/model-providers.json';
import gatewayInstancesFixture from '../../data/gateway-instances.json';
import virtualTokensFixture from '../../data/virtual-tokens.json';
import validationConfig from '../../data/validation-config.json';
```

- `routes/model-provider/model-provider.route.ts`：遍历创建所有供应商；边界值从 `validationConfig.modelProvider` 读取。
- `routes/gateway-instance/gateway-instance.route.ts`：遍历创建所有实例；边界值从 `validationConfig.gatewayInstance` 读取。
- `routes/virtual-token/virtual-token.route.ts`：遍历创建所有令牌；边界值从 `validationConfig.virtualToken` 读取。
- `routes/cross-module/cross-module-linkage.route.ts`：使用首个供应商/实例/令牌作为衔接测试对象。

后续新增测试数据时，只需修改对应 JSON，路线代码无需改动。

## 11. 原型阶段与真实环境阶段的差异

| 真实环境动作 | 原型阶段可验证的动作 |
|-------------|---------------------|
| 新建供应商并保存 | 打开新增表单、填写字段、点击保存 |
| 测试连接 | 原型中通常没有真实接口，用注释占位 |
| 添加/删除 API Key | 进入 API Keys 区域、点击新增/删除、填写别名 |
| 新建网关实例并关联供应商 | 打开新增弹窗、填写字段、选择供应商、保存 |
| 新建虚拟令牌 | 打开新增弹窗、选择供应商和 Key、保存 |
| 供应商禁用影响 | 原型暂未提供该交互，用注释占位 |
| 删除 | 原型使用 confirm，可自动接受完成删除 |
