'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useAmountVisibility } from './amount-visibility';
import type { FinanceEntry } from '@/lib/projects/task-logic';
import { taipeiToday } from '@/lib/projects/work-command';

type Props = {
  heading: string;
  initialTitle?: string;
  initialAmount?: number;
  onSave: (entry: FinanceEntry) => boolean;
  onCancel: () => void;
  onTaskOnly?: () => void;
};

const inputClass = 'w-full min-w-0 rounded-lg border border-work-control bg-work-input px-3 py-2.5 text-base text-work-ink';

export function FinanceEntryDialog({ heading, initialTitle = '', initialAmount, onSave, onCancel, onTaskOnly }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const { visible } = useAmountVisibility();
  const [amount, setAmount] = useState(initialAmount?.toString() ?? '');
  const [showAmount, setShowAmount] = useState(visible || initialAmount === undefined);
  const [error, setError] = useState('');
  const submitted = useRef(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitted.current) return;
    const data = new FormData(event.currentTarget);
    const title = String(data.get('title') ?? '').trim();
    const transactionDate = String(data.get('transactionDate') ?? '');
    const dueDate = String(data.get('dueDate') ?? '') || undefined;
    const price = Number(amount);
    if (!title || !amount.trim() || !Number.isFinite(price) || price < 0 || !transactionDate) {
      setError('請填寫項目名稱、有效金額與交易日。');
      return;
    }
    if (!onSave({ title, amount: price, transactionDate, dueDate })) {
      setError('無法建立收支項目。請確認目前的任務與月結狀態。');
      return;
    }
    submitted.current = true;
  }

  return (
    <dialog ref={dialog} aria-labelledby={headingId}
      onCancel={(event) => { event.preventDefault(); onCancel(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-work-line bg-work-surface p-5 text-work-ink shadow-xl backdrop:bg-black/35 sm:p-6">
      <h2 id={headingId} className="text-lg font-bold">{heading}</h2>
      <form onSubmit={submit} className="mt-4 grid gap-4">
        <label className="grid gap-1.5 text-sm font-semibold">
          項目名稱
          <input autoFocus required name="title" maxLength={200} defaultValue={initialTitle} className={inputClass} />
        </label>
        <div className="grid gap-1.5">
          {showAmount ? (
            <label className="grid gap-1.5 text-sm font-semibold">
              金額（NT$）
              <input type="number" min="0" step="0.01" inputMode="decimal" required value={amount}
                onChange={(event) => setAmount(event.target.value)} className={inputClass} />
            </label>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-work-paper px-3 py-2 text-sm">
              <span>套用預設金額</span>
              <button type="button" onClick={() => setShowAmount(true)} className="workspace-button min-h-11 px-2 text-work-link">顯示並編輯金額</button>
            </div>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            交易日
            <input type="date" required name="transactionDate" defaultValue={taipeiToday()} className={inputClass} />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            到期日（選填）
            <input type="date" name="dueDate" className={inputClass} />
          </label>
        </div>
        {error && <p role="alert" className="text-sm text-work-danger">{error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-work-line pt-3">
          <button type="button" onClick={onCancel} className="workspace-button min-h-11 px-3 text-sm">取消</button>
          {onTaskOnly && <button type="button" onClick={onTaskOnly} className="workspace-button min-h-11 px-3 text-sm">只建立任務</button>}
          <button type="submit" className="workspace-button workspace-button--primary min-h-11 px-4 text-sm font-semibold">
            {onTaskOnly ? '建立任務與收入' : '儲存'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
