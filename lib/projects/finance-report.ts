import { SettlementBatch, Task } from '@/types/project';

export type MonthlyFinanceReport = {
  month: string;
  received: number;
  paid: number;
  netCashFlow: number;
  outstandingReceivable: number;
  outstandingPayable: number;
  completed: Task[];
  outstanding: Task[];
  undatedCompleted: Task[];
};

const taskMonth = (task: Task) => (task.transactionDate ?? task.dueDate ?? task.updatedAt).slice(0, 7);

export function currentMonth(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function shiftMonth(month: string, offset: number) {
  const [year, monthNumber] = month.split('-').map(Number);
  const shifted = new Date(year, monthNumber - 1 + offset, 1);
  return currentMonth(shifted);
}

export function buildMonthlyFinanceReport(tasks: Task[], month: string, batches: SettlementBatch[] = []): MonthlyFinanceReport {
  const batchIds = new Set(batches.map((batch) => batch.id));
  const independent = tasks.filter((task) => task.moduleId === 'Finance'
    && (task.transactionType !== 'income' || !task.settlementBatchId || !batchIds.has(task.settlementBatchId)));
  const batchIncome: Task[] = batches.map((batch) => ({
    id: `batch:${batch.id}`,
    moduleId: 'Finance',
    title: `${batch.month} 月結`,
    status: batch.status,
    transactionType: 'income',
    amount: batch.total,
    isPaid: batch.status === 'paid',
    transactionDate: `${batch.month}-01`,
    dueDate: batch.dueDate,
    paidAt: batch.paidAt,
    updatedAt: batch.createdAt,
  }));
  const transactions = [...independent, ...batchIncome];
  const completed = transactions.filter((task) => task.isPaid && task.paidAt?.slice(0, 7) === month);
  const undatedCompleted = transactions.filter((task) => task.isPaid && !task.paidAt);
  const outstanding = transactions.filter((task) => !task.isPaid && taskMonth(task) <= month);
  const received = completed
    .filter((task) => task.transactionType === 'income')
    .reduce((sum, task) => sum + task.amount, 0);
  const paid = completed
    .filter((task) => task.transactionType !== 'income')
    .reduce((sum, task) => sum + task.amount, 0);
  const outstandingReceivable = outstanding
    .filter((task) => task.transactionType === 'income')
    .reduce((sum, task) => sum + task.amount, 0);
  const outstandingPayable = outstanding
    .filter((task) => task.transactionType !== 'income')
    .reduce((sum, task) => sum + task.amount, 0);

  return {
    month,
    received,
    paid,
    netCashFlow: received - paid,
    outstandingReceivable,
    outstandingPayable,
    completed,
    outstanding,
    undatedCompleted,
  };
}
