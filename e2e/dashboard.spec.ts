import { expect, Page, test } from '@playwright/test';
import { projectCacheKey } from '../lib/client/project-cache';

const projectId = '11111111-1111-4111-8111-111111111111';
const clientId = '22222222-2222-4222-8222-222222222222';
const now = '2026-07-27T00:00:00.000Z';
const project = {
  id: projectId,
  name: '手機測試專案',
  syncVersion: now,
  projectType: 'shortVideoEditing',
  isFlatRate: true,
  monthlySettlements: [],
  settlementBatches: [],
  budgetAmount: 0,
  defaultUnitPrice: 1000,
  tasks: [
    { id: 'task-1', moduleId: 'Scripting', title: '第一支影片', status: '待收素材', amount: 0, isPaid: false, updatedAt: now },
    { id: 'task-2', moduleId: 'Scripting', title: '修改影片', status: '修改中', dueDate: '2026-09-16', amount: 0, isPaid: false, updatedAt: now },
    { id: 'task-3', moduleId: 'Scripting', title: '九月已交付', status: '已交付', amount: 0, unitPrice: 1500, deliveredAt: '2026-09-10T00:00:00.000Z', isPaid: false, updatedAt: now },
    { id: 'income-1', moduleId: 'Finance', title: '七月收入', status: '💰 已入帳', transactionType: 'income', amount: 12000, isPaid: true, paidAt: '2026-07-05T00:00:00.000Z', updatedAt: now },
    { id: 'expense-1', moduleId: 'Finance', title: '七月支出', status: '💰 已入帳', transactionType: 'expense', amount: 3000, isPaid: true, paidAt: '2026-07-08T00:00:00.000Z', updatedAt: now },
    { id: 'expense-2', moduleId: 'Finance', title: '尚未支付', status: '待請款', transactionType: 'expense', amount: 7890, isPaid: false, updatedAt: now },
    { id: 'receivable-1', moduleId: 'Finance', title: '六月未收', status: '已請款', transactionType: 'income', transactionDate: '2026-06-20', dueDate: '2026-09-15', invoiceNumber: 'INV-09', amount: 123456, isPaid: false, updatedAt: now },
  ],
  moduleConfigs: [
    { moduleId: 'Scripting', customStatuses: ['待收素材', '剪輯中', '待確認', '修改中', '已交付'] },
    { moduleId: 'OnSite', customStatuses: ['準備中', '完成'] },
    { moduleId: 'PostProduction', customStatuses: ['初剪', '完成'] },
    { moduleId: 'Finance', customStatuses: ['待請款', '審核中', '已入帳'] },
  ],
};

async function mockApi(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-18T02:00:00Z'));
  await page.addInitScript(({ projectFixture, projectList, clientList, fixtureProjectId, fixtureClientId }) => {
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const originalFetch = window.fetch.bind(window);
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
      const method = input instanceof Request ? input.method : init?.method ?? 'GET';
      if (url.pathname === '/api/auth/session') return json({ id: 'user-1', email: 'tester@example.com' });
      if (url.pathname === '/api/auth/mfa') return json({ currentLevel: 'aal1', nextLevel: 'aal1', factors: [] });
      if (url.pathname === '/api/clients' && method === 'GET') return json(clientList);
      if (url.pathname === `/api/clients/${fixtureClientId}` && method === 'DELETE') {
        (window as typeof window & { __deletedClient?: boolean }).__deletedClient = true;
        return new Response(null, { status: 204 });
      }
      if (url.pathname === '/api/projects' && method === 'GET') return json(projectList);
      if (url.pathname === `/api/projects/${fixtureProjectId}` && method === 'GET') return json(projectFixture);
      if (url.pathname === `/api/projects/${fixtureProjectId}` && method === 'PATCH') {
        const body = input instanceof Request ? await input.clone().json() : JSON.parse(String(init?.body ?? '{}'));
        if (typeof body.archived === 'boolean') {
          const archivedAt = body.archived ? new Date().toISOString() : null;
          Object.assign(projectList[0], { archivedAt });
          return json({ archivedAt, updated_at: new Date().toISOString() });
        }
      }
      if (url.pathname === `/api/projects/${fixtureProjectId}` && method === 'PUT') {
        const body = input instanceof Request ? await input.clone().json() : JSON.parse(String(init?.body ?? '{}'));
        const syncVersion = new Date(Date.parse(projectFixture.syncVersion) + 1).toISOString();
        Object.assign(projectFixture, body, { syncVersion });
        Object.assign(projectList[0], { plannedCloseDate: body.plannedCloseDate, updated_at: syncVersion });
        for (const task of projectList[0].workCommandItems) {
          Object.assign(task, { waitingForClient: body.waitingForClientTaskIds?.includes(task.taskId) });
        }
        return json(projectFixture);
      }
      return originalFetch(input, init);
    }) as typeof window.fetch;
  }, {
    projectFixture: project,
    projectList: [{ id: projectId, name: project.name, clientId, clientName: '測試客戶', updated_at: now, taskCount: 2, outstandingAmount: 7890, outstandingReceivable: 123456, outstandingPayable: 7890, workCommandItems: [{ taskId: 'task-2', projectId, projectName: project.name, clientName: '測試客戶', title: '修改影片', status: '修改中', moduleId: 'Scripting', dueDate: '2026-09-16', updatedAt: now }], receivableItems: [{ id: 'income:receivable-1', projectId, projectName: project.name, clientName: '測試客戶', title: '六月未收', amount: 123456, dueDate: '2026-09-15', invoiceNumber: 'INV-09', source: 'income', status: 'invoiced', updatedAt: now }] }],
    clientList: [{ id: clientId, name: '測試客戶', created_at: now, updated_at: now }],
    fixtureProjectId: projectId,
    fixtureClientId: clientId,
  });
}

test('手機預設清單可直接移動任務，看板維持單一橫列', async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('navigation', { name: '工作區導覽' }).getByRole('button', { name: '專案', exact: true }).click();
  await page.getByRole('heading', { name: project.name }).click();

  const task = page.getByRole('button', { name: '修改影片', exact: true });
  await expect(task).toBeVisible();
  expect((await task.boundingBox())!.y).toBeLessThan(600);
  await page.getByLabel('修改影片的任務狀態').selectOption('剪輯中');
  await expect(page.getByLabel('修改影片的任務狀態')).toHaveValue('剪輯中');
  await page.getByRole('button', { name: '看板', exact: true }).click();
  const columns = await page.locator('.stage-column').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
  expect(columns.length).toBeGreaterThan(3);
  expect(new Set(columns).size).toBe(1);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow).toBe(false);
});

test('刪除客戶會呼叫 API 並從大廳移除客戶', async ({ page }) => {
  await mockApi(page);
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/');
  await page.getByRole('navigation', { name: '工作區導覽' }).getByRole('button', { name: '專案', exact: true }).click();
  await page.getByLabel('管理測試客戶').click();
  await page.getByRole('button', { name: '刪除客戶 測試客戶' }).click();

  await expect.poll(() => page.evaluate(() => (window as typeof window & { __deletedClient?: boolean }).__deletedClient)).toBe(true);
  await expect(page.getByRole('heading', { name: '測試客戶' })).toBeHidden();
});

test('大廳財務金額預設隱藏並可手動顯示', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');

  const financeSummary = page.getByRole('region', { name: '財務隱私控制' });
  await expect(financeSummary.getByText('財務金額已隱藏')).toBeVisible();
  await expect(financeSummary.getByText('NT$ 123,456')).toBeHidden();
  await expect(page.getByText('財務金額已隱藏')).toBeVisible();

  await financeSummary.getByRole('button', { name: '顯示金額' }).click();
  await expect(financeSummary.getByText('待收 NT$ 123,456')).toBeVisible();
  await expect(financeSummary.getByText('待付 NT$ 7,890')).toBeVisible();
  await page.getByRole('navigation', { name: '工作區導覽' }).getByRole('button', { name: '專案', exact: true }).click();
  await expect(page.getByText('待收 NT$ 123,456 · 待付 NT$ 7,890')).toBeVisible();
  await page.getByRole('heading', { name: project.name }).click();
  await page.getByRole('button', { name: '財務帳目', exact: true }).click();
  await page.getByRole('button', { name: '隱藏金額' }).click();
  await expect(page.getByText(/NT\$/)).toHaveCount(0);
  await page.getByRole('button', { name: /返回大廳/ }).click();
  await expect(page.getByText(/待收 NT\$/)).toHaveCount(0);
});

test('每日工作指揮台會優先顯示逾期工作與追款', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');

  const command = page.getByRole('region', { name: '每日工作指揮' });
  await expect(command).toBeVisible();
  await expect(command.getByText('已逾期').first()).toBeVisible();
  await expect(command.getByText('修改影片').first()).toBeVisible();
  await expect(command.getByText('INV-09')).toBeVisible();
  await command.getByRole('button', { name: /已逾期 修改影片/ }).click();
  await expect(page.getByText('製作完成度', { exact: true })).toBeVisible();
});

test('設定等回覆與結案日後，大廳可篩選並直接開啟工作或追款', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  const work = page.getByRole('region', { name: '今日工作清單' });
  const chase = page.getByRole('region', { name: '跨專案追款' });
  await work.getByRole('button', { name: /已逾期 修改影片/ }).click();
  const details = page.getByRole('complementary').filter({ hasText: '任務詳情' });
  const waiting = details.getByRole('checkbox', { name: '等客戶回覆' });
  await expect(waiting).toBeVisible();
  await waiting.check();
  await details.getByRole('button', { name: '關閉任務詳情' }).click();
  await page.getByText('專案設定', { exact: true }).click();
  await page.getByLabel('預計結案日').fill('2026-11-23');
  await page.getByRole('button', { name: /返回大廳/ }).click();

  await expect(work).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) < 640) await work.getByRole('button', { name: '更多', exact: true }).click();
  await work.getByRole('button', { name: '等客戶回覆 1' }).click();
  await expect(work.getByRole('button', { name: /修改影片/ })).toBeVisible();
  await work.getByRole('button', { name: '即將結案 1' }).click();
  await expect(work.getByRole('button', { name: /手機測試專案.*11\/23/ })).toBeVisible();
  await chase.getByRole('button', { name: '待請款 0', exact: true }).click();
  await expect(chase.getByText('這個篩選目前沒有款項。')).toBeVisible();
  await chase.getByRole('button', { name: '已請款待收 1' }).click();
  await chase.getByRole('button', { name: /INV-09/ }).click();
  await expect(page.getByRole('heading', { name: /財務帳目/ })).toBeVisible();
});

test('歸檔移出進行中，保留搜尋與追款，也可恢復', async ({ page }) => {
  await mockApi(page);
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: '工作區導覽' });
  await nav.getByRole('button', { name: '專案', exact: true }).click();
  await page.getByLabel(`${project.name}的更多操作`).click();
  await page.getByRole('button', { name: `歸檔 ${project.name}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: project.name, exact: true })).toHaveCount(0);
  await nav.getByRole('button', { name: '工作台', exact: true }).click();
  await expect(page.getByRole('region', { name: '跨專案追款' }).getByText('INV-09')).toBeVisible();
  await expect(page.getByRole('region', { name: '今日工作清單' }).getByText('修改影片')).toHaveCount(0);
  await nav.getByRole('button', { name: '專案', exact: true }).click();

  const search = page.getByRole('searchbox', { name: '搜尋客戶或專案' });
  await search.fill(project.name);
  await expect(page.getByRole('heading', { name: project.name, exact: true })).toBeVisible();
  await search.fill('');
  await page.getByRole('button', { name: '已歸檔', exact: true }).click();
  await page.getByLabel(`${project.name}的更多操作`).click();
  await page.getByRole('button', { name: `恢復 ${project.name}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: project.name, exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '進行中', exact: true }).click();
  await expect(page.getByRole('heading', { name: project.name, exact: true })).toBeVisible();
});

test('財務頁可依實際收付月份顯示月報', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await page.getByRole('navigation', { name: '工作區導覽' }).getByRole('button', { name: '專案', exact: true }).click();
  await page.getByRole('heading', { name: project.name }).click();
  await page.getByRole('button', { name: '財務帳目' }).click();
  await expect(page.getByRole('spinbutton')).toHaveCount(0);
  await expect(page.getByText(/NT\$/)).toHaveCount(0);
  await page.getByRole('button', { name: '顯示金額' }).click();
  await page.getByLabel('報表月份').fill('2026-07');

  const report = page.getByRole('region', { name: '月份財務報表' });
  await expect(report.getByText('NT$ 12,000', { exact: true })).toBeVisible();
  await expect(report.getByText('NT$ 3,000', { exact: true })).toBeVisible();
  await expect(report.getByText('+NT$ 9,000', { exact: true })).toBeVisible();
  await expect(report.getByText('六月未收')).toBeVisible();
});

test('長期專案可將當月已交付影片結案並從看板封存', async ({ page }) => {
  await mockApi(page);
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/');
  await page.getByRole('navigation', { name: '工作區導覽' }).getByRole('button', { name: '專案', exact: true }).click();
  await page.getByRole('heading', { name: project.name }).click();

  await page.getByRole('button', { name: '財務帳目', exact: true }).click();
  const settlement = page.getByRole('region', { name: '專案月結' });
  await settlement.getByLabel('結算月份').fill('2026-09');
  await expect(settlement.getByText('1 支待結案')).toBeVisible();
  await settlement.getByRole('button', { name: '完成本月結案' }).click();

  await expect(settlement.getByText('2026-09 · 1 支')).toBeVisible();
  await page.getByRole('button', {name: '← 製作任務'}).click();
  await expect(page.getByRole('button', {name: /已交付 · 1 項/})).toHaveCount(0);
});

test('雲端較慢時仍會先顯示本機專案與快取內容', async ({ page }) => {
  await page.addInitScript(({ projectFixture, fixtureProjectId, cacheKey }) => {
    localStorage.setItem(cacheKey, JSON.stringify(projectFixture));
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    window.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
      if (url.pathname === '/api/auth/session') return json({ id: 'user-1', email: 'tester@example.com' });
      if (url.pathname === '/api/auth/mfa') return json({ currentLevel: 'aal1', nextLevel: 'aal1', factors: [] });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (url.pathname === '/api/projects') return json([]);
      if (url.pathname === '/api/clients') return json([]);
      if (url.pathname === `/api/projects/${fixtureProjectId}`) return json(projectFixture);
      return json({ error: 'not mocked' });
    }) as typeof window.fetch;
  }, { projectFixture: project, fixtureProjectId: projectId, cacheKey: projectCacheKey('user-1', projectId) });

  await page.goto('/');
  await page.getByRole('navigation', { name: '工作區導覽' }).getByRole('button', { name: '專案', exact: true }).click();
  await expect(page.getByRole('heading', { name: project.name })).toBeVisible({ timeout: 1000 });
  await page.getByRole('heading', { name: project.name }).click();
  await expect(page.getByText('製作完成度', { exact: true })).toBeVisible({ timeout: 1000 });
});

test('大廳切換工作區，設定與新增表單按需顯示', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: '工作區導覽' });
  const navButton = (name: string) => nav.getByRole('button', { name, exact: true });
  await expect(navButton('工作台')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('region', { name: '今日工作清單' })).toBeVisible();
  await expect(page.getByRole('link', { name: '下載營運備份' })).toBeHidden();
  await expect(page.getByRole('heading', { name: '建立客戶專案' })).toBeHidden();

  await page.getByRole('button', { name: /新增專案/ }).click();
  await expect(navButton('專案')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByLabel('專案名稱', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /新增專案/ }).click();
  await expect(page.getByLabel('專案名稱', { exact: true })).toBeHidden();

  await navButton('設定').click();
  await expect(page.getByRole('region', { name: '帳號安全與 MFA' })).toBeVisible();
  await expect(page.getByRole('link', { name: '下載營運備份' })).toHaveAttribute('href', '/api/backups/download');

  await navButton('財務').click();
  await expect(page.getByRole('region', { name: '跨專案追款' })).toBeVisible();
  await expect(page.getByRole('region', { name: '今日工作清單' })).toBeHidden();
  await expect(page.getByRole('region', { name: '帳號安全與 MFA' })).toBeHidden();
  await page.getByRole('button', { name: /INV-09/ }).click();
  await page.getByRole('button', { name: /返回大廳/ }).click();
  await expect(navButton('財務')).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('暖白按鈕平時無框，以膠囊回應滑鼠和鍵盤', async ({ page }) => {
  await mockApi(page);
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' });
  await page.goto('/');

  const heading = page.getByRole('heading', { name: '工作台', exact: true });
  await expect(heading).toHaveCSS('color', 'rgb(44, 48, 40)');
  await expect(heading).toHaveCSS('font-family', /Workspace Noto Serif TC/);
  const titleFontLoaded = await page.evaluate(async () => {
    return (await document.fonts.load('600 32px "Workspace Noto Serif TC"', '工作台')).length > 0;
  });
  expect(titleFontLoaded).toBe(true);

  const header = page.locator('header.workspace-header');
  await expect(header).toHaveCSS('background-image', /linear-gradient\([^)]*rgb\(233, 238, 227\).*rgb\(250, 248, 243\)/);
  expect(await header.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)).toBe('rgb(193, 105, 60)');
  await expect(page.getByRole('region', { name: '今日工作清單' })).toHaveCSS('background-image', 'none');

  const create = page.getByRole('button', { name: '新增專案', exact: true });
  const showAmounts = page.getByRole('button', { name: '顯示金額', exact: true });
  for (const button of [create, showAmounts]) {
    await expect(button).toHaveCSS('background-color', button === create ? 'rgb(81, 110, 65)' : 'rgba(0, 0, 0, 0)');
    await expect(button).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
    await expect(button).toHaveCSS('border-top-left-radius', '999px');
  }
  if (await page.evaluate(() => matchMedia('(hover: hover)').matches)) {
    await showAmounts.hover();
    await expect(showAmounts).toHaveCSS('border-top-color', 'rgb(81, 110, 65)');
    await create.hover();
    await expect(create).toHaveCSS('background-color', 'rgb(67, 90, 54)');
    await expect(create.getByText('→')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 2, 0)');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(create).toHaveCSS('transition-duration', '0s');
  await expect(create.getByText('→')).toHaveCSS('transform', 'none');
  await page.getByRole('navigation', { name: '工作區導覽' }).getByRole('button', { name: '設定', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(create).toBeFocused();
  await expect(create).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '客戶與專案' })).toBeVisible();
  await expect(page.getByLabel('專案名稱', { exact: true })).toBeVisible();
});

test('深色系統設定下，大廳、看板、月結、財務和設定仍採暖白介面', async ({ page }) => {
  await mockApi(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const paper = 'rgb(255, 255, 255)';
  const canvas = 'rgb(250, 248, 243)';
  const nav = page.getByRole('navigation', { name: '工作區導覽' });
  const main = page.getByRole('main');
  await expect(page.locator('body')).toHaveCSS('background-color', canvas);
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');

  await nav.getByRole('button', { name: '設定', exact: true }).click();
  await expect(main).toHaveCSS('background-color', canvas);
  await expect(page.getByRole('region', { name: '帳號安全與 MFA' })).toHaveCSS('background-color', paper);
  await expect(page.getByRole('link', { name: '下載營運備份' })).toHaveCSS('border-top-left-radius', '999px');

  await nav.getByRole('button', { name: '財務', exact: true }).click();
  await expect(main).toHaveCSS('background-color', canvas);
  await expect(page.getByRole('region', { name: '跨專案追款' })).toHaveCSS('background-color', paper);

  await nav.getByRole('button', { name: '專案', exact: true }).click();
  await page.getByRole('button', { name: project.name, exact: true }).click();
  await page.getByRole('button', { name: '財務帳目', exact: true }).click();
  const settlement = page.getByRole('region', { name: '專案月結' });
  await expect(settlement).toHaveCSS('background-color', paper);
  await expect(main).toHaveCSS('background-color', canvas);
  await expect(settlement.getByRole('button', { name: '完成本月結案' })).toHaveCSS('border-top-left-radius', '999px');
  await expect(page.getByRole('region', { name: '月份財務報表' })).toHaveCSS('background-color', paper);
  await expect(main).toHaveCSS('background-color', canvas);
  if ((page.viewportSize()?.width ?? 0) < 600) {
    const title = await page.getByRole('heading', { name: /財務帳目/ }).boundingBox();
    expect(title?.height).toBeLessThan(48);
  }
});
