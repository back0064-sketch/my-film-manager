import { expect, test } from '@playwright/test';
import { buildProjectCommandSummary } from '../lib/projects/work-command';
import type { ProjectData, ProjectListItem } from '../types/project';

test('追款只在核對成功後顯示資料，暫時失敗可重試', async ({ page }) => {
  const updated_at = '2026-11-18T02:00:00Z';
  const customer = { clientId: 'client-1', clientName: '測試客戶', updated_at, taskCount: 1, outstandingAmount: 0, outstandingPayable: 0 };
  const projects: ProjectListItem[] = [
    { ...customer, id: 'paid-project', name: '已入帳專案', outstandingReceivable: 0, receivableItems: [] },
    { ...customer, id: 'overdue-project', name: '逾期專案', outstandingReceivable: 2400, receivableItems: [{
      id: 'batch:b', projectId: 'overdue-project', projectName: '逾期專案', title: '10 月月結', amount: 2400,
      invoiceNumber: 'TEST-02', dueDate: '2026-11-10', source: 'batch', status: 'invoiced', updatedAt: updated_at,
    }] },
  ];
  await page.clock.setFixedTime(new Date(updated_at));
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: { id: 'test-owner' } }));
  await page.route('**/api/auth/mfa', (route) => route.fulfill({ json: { currentLevel: 'aal1', nextLevel: 'aal1', factors: [] } }));
  await page.route('**/api/clients', (route) => route.fulfill({ json: [{ id: 'client-1', name: '測試客戶' }] }));
  let fail = false;
  let hold = false;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let cloudProjects = projects;
  await page.route('**/api/projects', async (route) => {
    if (hold) await pending;
    return fail ? route.fulfill({ status: 503, json: { error: '暫時無法讀取' } }) : route.fulfill({ json: cloudProjects });
  });

  const chase = page.getByRole('region', { name: '跨專案追款' });
  const finances = page.getByRole('region', { name: '財務隱私控制' });
  await page.goto('/');
  await expect(chase.getByText('逾期 1', { exact: true })).toBeVisible();
  await expect(chase.getByRole('button', { name: /TEST-02/ })).toHaveCount(1);
  await finances.getByRole('button', { name: '顯示金額' }).click();
  await expect(chase.getByText('NT$ 2,400').first()).toBeVisible();
  await expect(finances.getByText(/2,400/)).toBeVisible();

  fail = true;
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: '大廳目前無法取得雲端資料' })).toBeVisible();
  await expect(chase.getByRole('status')).toHaveText('暫時無法確認雲端款項。');
  await expect(chase.getByRole('button', { name: /TEST-02/ })).toHaveCount(0);
  await expect(chase.getByText('逾期 1', { exact: true })).toHaveCount(0);
  await expect(finances).toHaveCount(0);

  hold = true;
  fail = false;
  cloudProjects = projects.slice(0, 1);
  await chase.getByRole('button', { name: '重新核對' }).click();
  try {
    await expect(chase.getByRole('status')).toHaveText('正在核對雲端款項…');
    await expect(chase.getByRole('button', { name: /TEST-02/ })).toHaveCount(0);
  } finally {
    release();
  }
  await expect(chase.getByText('逾期 0', { exact: true })).toBeVisible();
  await expect(chase.getByText('這個篩選目前沒有款項。')).toBeVisible();
  await expect(chase.getByRole('button', { name: /TEST-02/ })).toHaveCount(0);
});


test('逾期任務重開與再交付時，工作台沿用已同步版本更新逾期數與清單', async ({ page }) => {
  const day = '2026-12-03';
  const startVersion = `${day}T02:00:00.000Z`;
  const id = '11111111-1111-4111-8111-111111111111';
  const title = '剪輯樣片';
  const dueDate = '2026-11-25';
  let project: ProjectData = {
    id, name: '測試影像專案', projectType: 'general', isFlatRate: false, syncVersion: startVersion,
    defaultUnitPrice: 0, budgetAmount: 0, monthlySettlements: [], settlementBatches: [],
    moduleConfigs: [
      { moduleId: 'Scripting', customStatuses: ['待收素材', '待確認', '已交付'] },
      { moduleId: 'Finance', customStatuses: ['待請款', '已收款'] },
    ],
    tasks: [
      { id: 'clip', title, moduleId: 'Scripting', status: '已交付', amount: 0, isPaid: false, dueDate, updatedAt: startVersion },
      { id: 'income', title: '測試款項', moduleId: 'Finance', status: '待請款', amount: 1000, isPaid: false,
        transactionType: 'income', transactionDate: '2026-12-01', updatedAt: startVersion },
    ],
  };
  let summarized = project;
  let lag = false;
  let writes = 0;
  const projectSummary = (data: ProjectData, version: string) => ({
    id, name: data.name, clientId: 'test-client', clientName: '測試客戶', updated_at: version,
    taskCount: data.tasks.length, outstandingReceivable: 1000, outstandingPayable: 0, outstandingAmount: 0,
    ...buildProjectCommandSummary(data, null, day),
  });
  await page.clock.setFixedTime(new Date(startVersion));
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: { id: 'project-status-test' } }));
  await page.route('**/api/auth/mfa', (route) => route.fulfill({ json: { currentLevel: 'aal1', nextLevel: 'aal1', factors: [] } }));
  await page.route('**/api/clients', (route) => route.fulfill({ status: 503, json: { error: '無法讀取客戶' } }));
  await page.route('**/api/projects', async (route) => {
    const version = lag ? summarized.syncVersion! : project.syncVersion!;
    return route.fulfill({ json: [projectSummary(summarized, version)] });
  });
  await page.route(`**/api/projects/${id}`, async (route) => {
    if (route.request().method() === 'PUT') {
      summarized = project;
      project = { ...route.request().postDataJSON(), syncVersion: new Date(Date.parse(startVersion) + ++writes).toISOString() };
    }
    return route.fulfill({ json: project });
  });

  const work = page.getByRole('region', { name: '今日工作清單' });
  const chase = page.getByRole('region', { name: '跨專案追款' });
  const nav = page.getByRole('navigation', { name: '工作區導覽' });
  await page.goto('/');
  await expect(work.getByRole('button', { name: '逾期 0' })).toBeVisible();
  await expect(chase.getByRole('button', { name: '待請款 1', exact: true })).toBeVisible();
  await nav.getByRole('button', { name: '專案', exact: true }).click();
  await page.getByRole('heading', { name: '測試影像專案', exact: true }).click();
  await page.getByRole('button', { name: /已交付 · 1 項/ }).click();
  await page.getByLabel(`${title}的任務狀態`).selectOption('待確認');
  await expect(page.getByText(`逾期 · ${dueDate}`)).toBeVisible();
  await expect(page.getByText(/已同步至雲端/)).toBeVisible();

  lag = true;
  await page.getByRole('button', { name: /返回大廳/ }).click();
  await nav.getByRole('button', { name: '工作台', exact: true }).click();
  await work.getByRole('button', { name: '逾期 1' }).click();
  await expect(work.getByRole('button', { name: /剪輯樣片.*待確認/ })).toBeVisible();
  await expect(chase.getByRole('status')).toHaveText('暫時無法確認雲端款項。');

  lag = false;
  await chase.getByRole('button', { name: '重新核對' }).click();
  await expect(chase.getByRole('button', { name: '待請款 1', exact: true })).toBeVisible();
  await expect(work.getByRole('button', { name: '逾期 1' })).toHaveAttribute('aria-pressed', 'true');
  await work.getByRole('button', { name: /剪輯樣片.*待確認/ }).click();
  await page.getByRole('combobox', { name: '任務狀態', exact: true }).selectOption('已交付');
  await expect(page.getByText(/已同步至雲端/)).toBeVisible();
  await page.getByRole('button', { name: '關閉任務詳情' }).click();
  await page.getByRole('button', { name: /返回大廳/ }).click();
  await expect(work.getByRole('button', { name: '逾期 0' })).toBeVisible();
  await expect(work.getByRole('button', { name: /剪輯樣片/ })).toHaveCount(0);
  expect(writes).toBe(2);

  await chase.getByRole('button', { name: /測試款項.*未設定期限|未設定期限.*測試款項/ }).click();
  const report = page.getByRole('region', { name: '月份財務報表' });
  const outstanding = report.locator('section').filter({ has: page.getByRole('heading', { name: '截至月底未結清' }) });
  await expect(outstanding.getByText('未設定期限', { exact: true })).toBeVisible();
  await expect(outstanding.getByText('2026-12-01', { exact: false })).toHaveCount(0);
});
