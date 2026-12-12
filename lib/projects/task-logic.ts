import { ModuleId, ProjectData, Task, TransactionType } from '@/types/project';
import { cleanCalendarDate, taipeiToday } from '@/lib/projects/work-command';

export type FinanceEntry = { title: string; amount: number; transactionDate: string; dueDate?: string };

const financeLabels: Partial<Record<ModuleId, string>> = {
  Scripting: '製作費',
  OnSite: '拍攝費',
  PostProduction: '剪輯費',
};

const createTaskId = () => crypto.randomUUID();

export function findLinkedIncome(project: ProjectData, task: Task) {
  return project.tasks.find((item) => item.moduleId === 'Finance' && item.transactionType === 'income'
    && (item.linkedTaskId === task.id || item.id === task.linkedTaskId));
}

export function settlementTaskIds(project: ProjectData) {
  return new Set(project.settlementBatches.flatMap((batch) =>
    [...batch.items, ...(batch.includedDeliveries ?? [])].map((item) => item.taskId),
  ));
}

export function taskIncomeStates(project: ProjectData) {
  const batched = settlementTaskIds(project);
  const linked = new Set<string>();
  const incomeIds = new Map<string, string | undefined>();
  for (const item of project.tasks) {
    if (item.moduleId !== 'Finance' || item.transactionType !== 'income') continue;
    incomeIds.set(item.id, item.settlementBatchId);
    if (item.linkedTaskId) {
      linked.add(item.linkedTaskId);
      if (item.settlementBatchId) batched.add(item.linkedTaskId);
    }
  }

  return new Map(project.tasks.filter((task) => task.moduleId !== 'Finance').map((task) => {
    const forwardIncome = task.linkedTaskId;
    const hasBatch = task.settlementBatchId || batched.has(task.id) || (forwardIncome && incomeIds.get(forwardIncome));
    const hasIncome = linked.has(task.id) || (forwardIncome && incomeIds.has(forwardIncome));
    const state = hasBatch ? 'batched' : hasIncome ? 'linked' : 'missing';
    return [task.id, state] as const;
  }));
}

function financeTitle(taskTitle: string, label: string) {
  const suffix = ` (${label})`;
  return taskTitle.slice(0, 200 - suffix.length) + suffix;
}

export function linkedIncomeTitle(project: ProjectData, taskTitle: string) {
  return financeTitle(taskTitle, project.isFlatRate ? '影片收入' : '任務收入');
}

export function addFinanceEntryToProject(project: ProjectData, type: TransactionType, entry: FinanceEntry, taskId?: string): ProjectData {
  const title = entry.title.trim();
  const transactionDate = cleanCalendarDate(entry.transactionDate);
  const dueDate = cleanCalendarDate(entry.dueDate);
  if (!title || title.length > 200 || !Number.isFinite(entry.amount) || entry.amount < 0
    || !transactionDate || (entry.dueDate && !dueDate)) return project;

  const task = taskId ? project.tasks.find((item) => item.id === taskId && item.moduleId !== 'Finance') : undefined;
  if (taskId && (type !== 'income' || !task || taskIncomeStates(project).get(taskId) !== 'missing')) return project;
  const financeStatus = project.moduleConfigs.find((config) => config.moduleId === 'Finance')?.customStatuses[0] ?? '待請款';
  const finalStatus = task && project.moduleConfigs.find((config) => config.moduleId === task.moduleId)?.customStatuses.at(-1);
  const now = new Date().toISOString();
  const financeTask: Task = {
    id: createTaskId(), moduleId: 'Finance', status: financeStatus, title, transactionType: type,
    amount: entry.amount, isPaid: false, updatedAt: now, transactionDate, dueDate,
    linkedTaskId: task?.id,
    readyForCollection: task ? task.status === finalStatus : undefined,
  };

  // Non-flat-rate tasks can already point to their linked expense.
  const tasks = task && project.isFlatRate
    ? project.tasks.map((item) => item.id === task.id
      ? { ...item, linkedTaskId: financeTask.id, unitPrice: entry.amount, updatedAt: now } : item)
    : project.tasks;
  return { ...project, tasks: [...tasks, financeTask] };
}

export function addTaskWithIncomeToProject(project: ProjectData, title: string, moduleId: ModuleId, status: string, entry: FinanceEntry): ProjectData {
  if (moduleId === 'Finance' || !title.trim() || title.length > 200) return project;
  const created = addTaskToProject(project, title.trim(), moduleId, status);
  const task = created.tasks[project.tasks.length];
  const withIncome = addFinanceEntryToProject(created, 'income', entry, task.id);
  return withIncome === created ? project : withIncome;
}

export function addTaskToProject(project: ProjectData, title: string, moduleId: ModuleId, status: string, transactionType?: 'income' | 'expense', transactionAmount?: number, linkedIncomeAmount?: number): ProjectData {
  const taskId = createTaskId();
  const task: Task = { id: taskId, moduleId, title, status, amount: 0, isPaid: false, updatedAt: new Date().toISOString() };
  if (moduleId !== 'Finance' && transactionType === 'income' && transactionAmount !== undefined) task.unitPrice = Math.max(0, transactionAmount);
  const label = financeLabels[moduleId];
  if (!label) {
    if (moduleId !== 'Finance') return { ...project, tasks: [...project.tasks, task] };
    const type = transactionType ?? 'expense';
    const financeTask: Task = {
      ...task,
      transactionType: type,
      amount: Math.max(0, transactionAmount ?? 0),
      transactionDate: type === 'income' ? taipeiToday() : undefined,
    };
    return { ...project, tasks: [...project.tasks, financeTask] };
  }

  if (project.isFlatRate && transactionAmount === undefined) return { ...project, tasks: [...project.tasks, task] };

  const financeStatus = project.moduleConfigs.find((config) => config.moduleId === 'Finance')?.customStatuses[0] ?? '📝 待請款';
  const createFinanceTask = (type: 'income' | 'expense', amount: number, suffix: string): Task => ({ id: createTaskId(), moduleId: 'Finance', title: financeTitle(title, suffix), status: financeStatus, amount: Math.max(0, amount), isPaid: false, transactionType: type, transactionDate: type === 'income' ? taipeiToday() : undefined, linkedTaskId: taskId, updatedAt: new Date().toISOString() });
  if (project.isFlatRate) {
    const income = createFinanceTask('income', transactionAmount ?? 0, '影片收入');
    task.linkedTaskId = income.id;
    return { ...project, tasks: [...project.tasks, task, income] };
  }
  const expense = createFinanceTask('expense', 0, label);
  const income = linkedIncomeAmount === undefined ? [] : [createFinanceTask('income', linkedIncomeAmount, '任務收入')];
  task.linkedTaskId = expense.id;
  return { ...project, tasks: [...project.tasks, task, expense, ...income] };
}

export function deleteTaskFromProject(project: ProjectData, taskId: string): ProjectData {
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) return project;
  if (task.moduleId === 'Finance') {
    return { ...project, tasks: project.tasks.filter((item) => item.id !== taskId) };
  }
  const linkedFinanceIds = new Set(
    project.tasks
      .filter((item) => item.moduleId === 'Finance' && (item.linkedTaskId === taskId || item.id === task.linkedTaskId))
      .map((item) => item.id),
  );
  return { ...project, tasks: project.tasks.filter((item) => item.id !== taskId && !linkedFinanceIds.has(item.id)) };
}

export function updateTaskInProject(project: ProjectData, taskId: string, updates: Partial<Task>): ProjectData {
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) return project;

  const now = new Date().toISOString();
  let tasks = project.tasks.map((item) => item.id === taskId ? { ...item, ...updates, updatedAt: now } : item);
  const changed = tasks.find((item) => item.id === taskId)!;
  const isLinkedFinanceTask = (item: Task) => item.moduleId === 'Finance'
    && (item.linkedTaskId === changed.id || item.id === changed.linkedTaskId);

  if (updates.title && changed.moduleId !== 'Finance') {
    tasks = tasks.map((item) => {
      if (!isLinkedFinanceTask(item)) return item;
      if (item.transactionType !== 'income') {
        return { ...item, title: financeTitle(changed.title, financeLabels[changed.moduleId] ?? '費用'), updatedAt: now };
      }
      const generatedTitle = linkedIncomeTitle(project, task.title);
      const legacyTitle = `${task.title} (任務收入)`;
      if (item.title !== generatedTitle && item.title !== legacyTitle) return item;
      return { ...item, title: linkedIncomeTitle(project, changed.title), updatedAt: now };
    });
  }

  if (changed.moduleId !== 'Finance' && updates.status !== undefined) {
    const finalStatus = project.moduleConfigs.find((config) => config.moduleId === changed.moduleId)?.customStatuses.at(-1);
    tasks = tasks.map((item) => item.id !== changed.id ? item : {
      ...item,
      deliveredAt: changed.status === finalStatus ? item.deliveredAt ?? now : item.settlementBatchId ? item.deliveredAt : undefined,
    });
    tasks = tasks.map((item) => isLinkedFinanceTask(item) && item.transactionType === 'income'
      ? { ...item, readyForCollection: changed.status === finalStatus, updatedAt: now }
      : item);
  }

  if (changed.moduleId === 'Finance' && updates.status !== undefined && updates.isPaid === undefined) {
    const statuses = project.moduleConfigs.find((config) => config.moduleId === 'Finance')?.customStatuses ?? [];
    const isPaid = updates.status === statuses.at(-1);
    tasks = tasks.map((item) => item.id !== taskId ? item : {
      ...item,
      isPaid,
      previousStatus: isPaid ? task.status : undefined,
      paidAt: isPaid ? now : undefined,
    });
  }

  if (changed.moduleId === 'Finance' && updates.isPaid !== undefined) {
    const statuses = project.moduleConfigs.find((config) => config.moduleId === 'Finance')?.customStatuses ?? [];
    tasks = tasks.map((item) => item.id !== taskId ? item : updates.isPaid
      ? { ...item, previousStatus: item.status, status: statuses.at(-1) ?? item.status, paidAt: now }
      : { ...item, status: item.previousStatus ?? statuses[0] ?? item.status, previousStatus: undefined, paidAt: undefined });
  }
  return { ...project, tasks };
}
