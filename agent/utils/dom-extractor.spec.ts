import { test, expect } from '../../fixtures';
import { extractDomInfo } from './dom-extractor';
import type { AgentConfig } from '../config/agent-config';

function createTestConfig(overrides?: Partial<AgentConfig>): AgentConfig {
    return {
        contextClasses: [
            '.custom-sider',
            '.page-strategy',
            '.inner-tab-context',
            '.custom-titlebar',
            '.outer-tab-context',
            '.custom-search-left',
        ],
        ...overrides,
    };
}

test('extractDomInfo captures interactive elements', async ({ page }) => {
    await page.setContent(`
    <html><head><title>Demo</title></head>
    <body>
      <button id="btn" data-testid="submit">Save</button>
      <input type="text" aria-label="Username" placeholder="name" />
      <a href="/list">List</a>
    </body></html>
  `);
    const info = await extractDomInfo(page);
    expect(info.title).toBe('Demo');
    expect(info.elements.some((e) => e.dataTestid === 'submit')).toBe(true);
    expect(info.elements.some((e) => e.ariaLabel === 'Username')).toBe(true);
});

test('extractDomInfo 将自定义侧边栏子元素标记为全局导航', async ({ page }) => {
    await page.setContent(`
    <html><head><title>Demo</title></head>
    <body>
      <aside class="custom-sider">
        <a href="/menu1">Menu 1</a>
        <button>Menu 2</button>
      </aside>
      <main>
        <button id="content-btn">Content Button</button>
      </main>
    </body></html>
  `);
    const info = await extractDomInfo(page, undefined, createTestConfig());
    const navTexts = info.elements
        .filter((e) => e.isGlobalNav)
        .map((e) => e.text)
        .sort();
    expect(navTexts).toEqual(['Menu 1', 'Menu 2']);
    expect(info.elements.some((e) => e.id === 'content-btn' && !e.isGlobalNav)).toBe(true);
});

test('extractDomInfo 采集内容区容器并设置 contextClass', async ({ page }) => {
    await page.setContent(`
    <html><head><title>Demo</title></head>
    <body>
      <aside class="custom-sider"><a href="/menu">Menu</a></aside>
      <div class="ant-layout-content">
        <div class="page-strategy">
          <div class="custom-titlebar">风险策略</div>
          <div class="ant-input-search"><input type="text" placeholder="请输入关键字" /></div>
          <div class="table-box"><div class="ant-table">table content</div></div>
        </div>
      </div>
    </body></html>
  `);
    const info = await extractDomInfo(page, undefined, createTestConfig());
    expect(info.elements.some((e) => e.class?.includes('custom-titlebar'))).toBe(true);
    expect(info.elements.some((e) => e.class?.includes('ant-table'))).toBe(true);

    const searchInput = info.elements.find(
        (e) => e.tag === 'input' && e.placeholder?.includes('关键字')
    );
    expect(searchInput?.contextClass).toBe('ant-input-search');

    const table = info.elements.find((e) => e.class?.includes('ant-table'));
    expect(table?.contextClass).toBe('table-box');

    const titleBar = info.elements.find((e) => e.class?.includes('custom-titlebar'));
    expect(titleBar?.contextClass).toBe('page-strategy');
});

test('extractDomInfo 计算 Tab 栏上下文以区分不同 Tab 组', async ({ page }) => {
    await page.setContent(`
    <html><head><title>Demo</title></head>
    <body>
      <div class="outer-tab-context">
        <div class="ant-tabs-bar">
          <div role="tab">外层 Tab A</div>
          <div role="tab">外层 Tab B</div>
        </div>
        <div class="inner-tab-context">
          <div class="ant-tabs-bar">
            <div role="tab">内层 Tab 1</div>
            <div role="tab">内层 Tab 2</div>
          </div>
        </div>
      </div>
    </body></html>
  `);
    const info = await extractDomInfo(page, undefined, createTestConfig());
    const outerTab = info.elements.find((e) => e.text === '外层 Tab A');
    const innerTab = info.elements.find((e) => e.text === '内层 Tab 1');

    expect(outerTab?.tabBarContextClass).toBe('outer-tab-context');
    expect(innerTab?.tabBarContextClass).toBe('inner-tab-context');
});

test('extractDomInfo 识别抽屉内元素并排除遮罩层', async ({ page }) => {
    await page.setContent(`
    <html><head><title>Demo</title></head>
    <body>
      <div class="ant-drawer">
        <div class="ant-drawer-content">
          <button class="drawer-btn">抽屉按钮</button>
        </div>
      </div>
      <div class="ant-drawer-mask"></div>
      <button class="page-btn">页面按钮</button>
    </body></html>
  `);
    const info = await extractDomInfo(page, undefined, createTestConfig());
    const drawerBtn = info.elements.find((e) => e.text === '抽屉按钮');
    const pageBtn = info.elements.find((e) => e.text === '页面按钮');

    expect(drawerBtn?.isInDrawer).toBe(true);
    expect(pageBtn?.isInDrawer).toBeFalsy();
    expect(info.elements.some((e) => e.class?.includes('ant-drawer-mask'))).toBe(false);
});

test('extractDomInfo 不将隐藏的 ant-select-search__field 作为可见输入框', async ({ page }) => {
    await page.setContent(`
    <html><head><title>Demo</title></head>
    <body>
      <div class="custom-search-left">
        <div class="ant-select" style="display:none">
          <input class="ant-select-search__field" type="text" value="" />
        </div>
        <input type="text" placeholder="请输入关键字" />
      </div>
    </body></html>
  `);
    const info = await extractDomInfo(page, undefined, createTestConfig());
    const hiddenSelectInput = info.elements.find((e) => e.class?.includes('ant-select-search__field'));
    const realInput = info.elements.find((e) => e.placeholder === '请输入关键字');

    // 隐藏的 select 搜索字段仍然会被采集，但标记为不可见
    expect(hiddenSelectInput).toBeDefined();
    expect(hiddenSelectInput?.visible).toBe(false);
    expect(realInput?.visible).toBe(true);
});
