import { expect, test } from '@playwright/test';
import { buildProjectCommandSummary } from '../lib/projects/work-command';
import type { ProjectData, ProjectListItem } from '../types/project';

test('任務補建與手動收支共用站內表單，批次計價只列一次', async ({ page }) => {
  const id = '11111111-1111-4111-8111-111111111111';
  const day = '2026-12-13';
  const version = `${day}T03:00:00.000Z`;
  let project: ProjectData = {
    id, name: '測試影像專案', projectType: 'shortVideoEditing', isFlatRate: true, syncVersion: version,
    defaultUnitPrice: 1000, budgetAmount: 0, monthlySettlements: [],
    moduleConfigs: [
      { moduleId: 'Scripting', customStatuses: ['待收素材', '已交付'] },
      { moduleId: 'Finance', customStatuses: ['待請款', '已入帳'] },
    ],
    tasks: [
      { id: 'already-batched', moduleId: 'Scripting', title: '已有月結的影片', status: '已交付', amount: 0,
        deliveredAt: day, isPaid: false, updatedAt: version },
      { id: 'linked-batched', moduleId: 'Finance', title: '已有月結的連動列', status: '待請款', transactionType: 'income',
        amount: 800, linkedTaskId: 'already-batched', settlementBatchId: 'batch-dec', isPaid: false, updatedAt: version, transactionDate: day },
    ],
    settlementBatches: [{
      id: 'batch-dec', month: '2026-12', status: 'draft', subtotal: 800, adjustment: 0, total: 800, createdAt: version,
      items: [{ taskId: 'already-batched', title: '已有月結的影片', unitPrice: 800, deliveredAt: day }],
    }],
  };
  let writes = 0;
  await page.clock.setFixedTime(new Date(version));
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: { id: 'entry-fixture-owner' } }));
  await page.route('**/api/auth/mfa', (route) => route.fulfill({ json: { currentLevel: 'aal1', nextLevel: 'aal1', factors: [] } }));
  await page.route('**/api/clients', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/projects', (route) => {
    const summary: ProjectListItem = {
      id, name: project.name, clientId: null, clientName: null, taskCount: project.tasks.length, updated_at: project.syncVersion!,
      outstandingAmount: 0, outstandingPayable: 0, outstandingReceivable: 800, ...buildProjectCommandSummary(project, null, day),
    };
    return route.fulfill({ json: [summary] });
  });
  await page.route(`**/api/projects/${id}`, async (route) => {
    if (route.request().method() === 'PUT') {
      project = { ...route.request().postDataJSON(), syncVersion: new Date(Date.parse(version) + ++writes).toISOString() };
    }
    return route.fulfill({ json: project });
  });

  const taskRegion = page.getByRole('region', { name: '製作任務' });
  const detailIncome = page.getByRole('region', { name: '連動收入' });
  const dialog = page.getByRole('dialog');
  const synced = page.getByText(/已同步至雲端/);
  await page.goto('/');
  await page.getByRole('navigation', { name: '工作區導覽' }).getByRole('button', { name: '專案', exact: true }).click();
  await page.getByRole('button', { name: project.name, exact: true }).click();
  await expect(synced).toBeVisible();
  await taskRegion.getByRole('button', { name: /已交付 · 1 項/ }).click();
  await taskRegion.getByRole('button', { name: '已有月結的影片', exact: true }).click();
  await expect(detailIncome).toHaveText('收入已納入月結。');
  await expect(detailIncome.getByRole('button', { name: '建立連動收入' })).toHaveCount(0);
  await page.getByRole('button', { name: '關閉任務詳情' }).click();

  await taskRegion.getByRole('button', { name: /新增任務/ }).click();
  await taskRegion.getByRole('textbox', { name: '新任務名稱' }).fill('剪輯樣片');
  await taskRegion.getByRole('button', { name: '新增', exact: true }).click();
  await expect(dialog.getByRole('heading')).toHaveText('新增任務與收入');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(taskRegion.getByRole('textbox', { name: '新任務名稱' })).toHaveValue('剪輯樣片');
  expect(writes).toBe(0);
  await taskRegion.getByRole('button', { name: '新增', exact: true }).click();
  await dialog.getByRole('button', { name: '只建立任務' }).click();
  await expect(synced).toBeVisible();
  await expect(taskRegion.getByText('未建連動收入')).toBeVisible();
  await taskRegion.getByRole('button', { name: '剪輯樣片', exact: true }).click();
  await detailIncome.getByRole('button', { name: '建立連動收入' }).click();
  await expect(dialog.getByText('套用預設金額')).toBeVisible();
  await dialog.getByRole('button', { name: '顯示並編輯金額' }).click();
  await expect(dialog.getByRole('spinbutton', { name: '金額（NT$）' })).toHaveValue('1000');
  await dialog.getByRole('spinbutton', { name: '金額（NT$）' }).fill('1200');
  await dialog.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(detailIncome).toHaveText('已建立連動收入。');
  await expect(synced).toBeVisible();
  const taskId = project.tasks.find((task) => task.title === '剪輯樣片')?.id;
  expect(project.tasks.filter((task) => task.linkedTaskId === taskId && task.transactionType === 'income')).toHaveLength(1);
  await page.getByRole('button', { name: '關閉任務詳情' }).click();
  await taskRegion.getByRole('button', { name: /新增任務/ }).click();
  await taskRegion.getByRole('textbox', { name: '新任務名稱' }).fill('訪談預告');
  await taskRegion.getByRole('button', { name: '新增', exact: true }).click();
  await dialog.getByRole('button', { name: '建立任務與收入' }).click();
  await expect(synced).toBeVisible();
  const trailer = project.tasks.find((task) => task.title === '訪談預告');
  expect(project.tasks.find((task) => task.linkedTaskId === trailer?.id)).toMatchObject({ amount: 1000, transactionType: 'income' });

  await page.getByRole('button', { name: '財務帳目', exact: true }).click();
  await page.getByRole('button', { name: /新增收入/ }).click();
  await dialog.getByRole('textbox', { name: '項目名稱' }).fill('額外收入');
  await dialog.getByRole('spinbutton', { name: '金額（NT$）' }).fill('300');
  await dialog.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(synced).toBeVisible();
  await page.getByRole('button', { name: /新增支出/ }).click();
  await dialog.getByRole('textbox', { name: '項目名稱' }).fill('器材支出');
  await dialog.getByRole('spinbutton', { name: '金額（NT$）' }).fill('500');
  await dialog.getByLabel('到期日（選填）').fill('2026-12-20');
  await dialog.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(synced).toBeVisible();
  expect(project.tasks.find((task) => task.title === '額外收入')).toMatchObject({ amount: 300, transactionType: 'income' });
  expect(project.tasks.find((task) => task.title === '器材支出')).toMatchObject({ amount: 500, transactionType: 'expense', dueDate: '2026-12-20' });
  const report = page.getByRole('region', { name: '月份財務報表' });
  await expect(report.getByText('2026-12 月結', { exact: true })).toBeVisible();
  await expect(report.getByText('已有月結的連動列', { exact: true })).toHaveCount(0);
});
