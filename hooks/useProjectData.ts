import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, projectApi } from '@/lib/client/project-api';
import { projectCacheKey } from '@/lib/client/project-cache';
import { cleanProjectData, createProjectData, switchProjectTemplate } from '@/lib/project-data';
import { closeSettlementMonth, correctUnsettledDeliveryDate, recordDeliveryCoveredByPayment, reopenSettlementBatch as reopenSettlementBatchInProject, updateSettlementBatch as updateSettlementBatchInProject, withdrawSettlementInvoice } from '@/lib/projects/settlement-logic';
import { addFinanceEntryToProject, addTaskToProject, addTaskWithIncomeToProject, type FinanceEntry, deleteTaskFromProject, updateTaskInProject } from '@/lib/projects/task-logic';
import { cleanPlannedCloseDate } from '@/lib/projects/work-command';
import { ModuleId, MonthlySettlement, ProjectData, ProjectType, SettlementBatch, Task, TransactionType } from '@/types/project';

export type SyncStatus = 'syncing' | 'synced' | 'error' | 'conflict';
export type SyncConflict = { local: ProjectData; remote: ProjectData | null; detectedAt: string };

export function useProjectData(projectId: string, userId: string) {
  const [project, setProject] = useState<ProjectData | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('syncing');
  const [lastSavedProject, setLastSavedProject] = useState<ProjectData>();
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncConflict, setSyncConflict] = useState<SyncConflict | null>(null);
  const [readyToSync, setReadyToSync] = useState(false);
  const syncVersion = useRef<string | null>(null);
  const persistedChangeVersion = useRef(0);
  const localChangeVersion = useRef(0);
  const projectRef = useRef<ProjectData | null>(null);
  const pendingSave = useRef<Promise<boolean>>(Promise.resolve(true));

  const syncProject = useCallback((projectToSync: ProjectData) => {
    setSyncStatus('syncing');
    setSyncError(null);
    const save = pendingSave.current.then(async () => {
      // Use the previous save's version when edits arrive while a request is in flight.
      if (projectRef.current !== projectToSync) return false;
      try {
        const changeVersion = localChangeVersion.current;
        const saved = await projectApi.save({ ...projectToSync, syncVersion: syncVersion.current ?? undefined });
        syncVersion.current = saved.syncVersion ?? null;
        persistedChangeVersion.current = changeVersion;
        if (projectRef.current === projectToSync) {
          localStorage.setItem(projectCacheKey(userId, projectToSync.id), JSON.stringify(saved));
          setLastSavedProject(saved);
          setLastSyncedAt(new Date().toISOString());
          setSyncStatus('synced');
          setSyncConflict(null);
        }
        return true;
      } catch (error) {
        if (projectRef.current !== projectToSync) return false;
        const message = error instanceof Error ? error.message : '同步失敗';
        setSyncError(message);
        if (error instanceof ApiClientError && error.status === 409) {
          setSyncConflict({
            local: projectToSync,
            remote: error.details?.conflict?.remoteProject ?? null,
            detectedAt: new Date().toISOString(),
          });
          setSyncStatus('conflict');
        } else setSyncStatus(message.includes('同步衝突') ? 'conflict' : 'error');
        return false;
      }
    });
    pendingSave.current = save;
    return save;
  }, [userId]);

  useEffect(() => {
    let cancelled = false;

    async function loadProject() {
      setLastSavedProject(undefined);
      localChangeVersion.current = 0;
      persistedChangeVersion.current = 0;
      projectRef.current = null;
      const loadVersion = localChangeVersion.current;
      setReadyToSync(false);
      setLoading(true);
      let localProject: ProjectData | null = null;
      const cacheKey = projectCacheKey(userId, projectId);
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        try {
          localProject = cleanProjectData(JSON.parse(cached), projectId);
          if (localProject && !cancelled) {
            projectRef.current = localProject;
            setProject(localProject);
            setLoading(false);
          }
        } catch {
          localStorage.removeItem(cacheKey);
        }
      }

      let cloudProject: ProjectData | null = null;
      let cloudLoaded = false;
      try {
        cloudProject = await projectApi.get(projectId);
        cloudLoaded = true;
      } catch { /* Offline mode keeps local data. */ }

      if (!cancelled) {
        const changedDuringLoad = localChangeVersion.current !== loadVersion;
        const nextProject = changedDuringLoad
          ? projectRef.current ?? localProject ?? createProjectData(projectId)
          : cloudProject ?? localProject ?? createProjectData(projectId);
        syncVersion.current = nextProject.syncVersion ?? null;
        projectRef.current = nextProject;
        setProject(nextProject);
        localStorage.setItem(cacheKey, JSON.stringify(nextProject));
        if (cloudLoaded) {
          setLastSyncedAt(new Date().toISOString());
          if (!changedDuringLoad) setSyncStatus('synced');
        } else {
          setSyncStatus('error');
        }
        setLoading(false);
        setReadyToSync(true);
      }
    }

    void loadProject();
    return () => { cancelled = true; };
  }, [projectId, userId]);

  useEffect(() => {
    if (!project || loading || !readyToSync || localChangeVersion.current === persistedChangeVersion.current) return;
    const timer = window.setTimeout(async () => {
      localStorage.setItem(projectCacheKey(userId, projectId), JSON.stringify(project));
      await syncProject(project);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [loading, project, projectId, readyToSync, syncProject, userId]);

  const updateProject = (updater: (current: ProjectData) => ProjectData) => {
    const current = projectRef.current;
    if (!current) return false;
    const next = updater(current);
    if (next === current || JSON.stringify(next) === JSON.stringify(current)) return false;
    projectRef.current = next;
    localChangeVersion.current += 1;
    setSyncStatus('syncing');
    setProject(next);
    return true;
  };

  const retrySync = async () => {
    if (!project) return;
    localStorage.setItem(projectCacheKey(userId, projectId), JSON.stringify(project));
    await syncProject(project);
  };

  const resolveConflict = async (choice: 'cloud' | 'local') => {
    if (!project) return;
    try {
      const cloud = syncConflict?.remote ?? await projectApi.get(projectId);
      if (!cloud) {
        syncVersion.current = null;
        await syncProject(project);
        return;
      }
      syncVersion.current = cloud.syncVersion ?? null;
      if (choice === 'cloud') {
        setLastSavedProject(undefined);
        projectRef.current = cloud;
        setProject(cloud);
        localStorage.setItem(projectCacheKey(userId, projectId), JSON.stringify(cloud));
        persistedChangeVersion.current = localChangeVersion.current;
        setSyncError(null);
        setSyncStatus('synced');
        setLastSyncedAt(new Date().toISOString());
        setSyncConflict(null);
      } else {
        await syncProject(project);
      }
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : '衝突處理失敗');
      setSyncStatus('error');
    }
  };

  const renameProject = (name: string) => {
    const nextName = name.trim();
    if (!nextName) return false;
    updateProject((current) => ({ ...current, name: nextName }));
    return true;
  };

  const updateBudget = (amount: number) => {
    updateProject((current) => ({ ...current, budgetAmount: Math.max(0, amount) }));
  };

  const updateDefaultUnitPrice = (amount: number) => {
    updateProject((current) => ({ ...current, defaultUnitPrice: Math.max(0, amount) }));
  };

  const closeMonth = (month: string) => {
    updateProject((current) => closeSettlementMonth(current, month));
  };

  const setDeliveryDate = (taskId: string, date: string) => {
    const current = projectRef.current;
    if (!current) return false;
    const next = correctUnsettledDeliveryDate(current, taskId, date);
    if (next === current) return false;
    updateProject((latest) => latest === current ? next : correctUnsettledDeliveryDate(latest, taskId, date));
    return true;
  };

  const recordCoveredDelivery = (batchId: string, taskId: string) => {
    const current = projectRef.current;
    if (!current) return false;
    const next = recordDeliveryCoveredByPayment(current, batchId, taskId);
    if (next === current) return false;
    updateProject((latest) => latest === current ? next : recordDeliveryCoveredByPayment(latest, batchId, taskId));
    return true;
  };

  const updateSettlementBatch = (id: string, updates: Partial<Pick<SettlementBatch, 'adjustment' | 'invoiceDate' | 'invoiceNumber' | 'dueDate' | 'notes' | 'status'>>) => {
    updateProject((current) => updateSettlementBatchInProject(current, id, updates));
  };

  const reopenSettlementBatch = (id: string) => {
    updateProject((current) => reopenSettlementBatchInProject(current, id));
  };

  const withdrawInvoice = (id: string) => {
    updateProject((current) => withdrawSettlementInvoice(current, id));
  };

  const addMonthlySettlement = () => {
    updateProject((current) => ({ ...current, monthlySettlements: [...current.monthlySettlements, { id: crypto.randomUUID(), month: new Date().toISOString().slice(0, 7), deliveredCount: 0, unitPrice: 0, status: 'pending' }] }));
  };

  const updateMonthlySettlement = (id: string, updates: Partial<MonthlySettlement>) => {
    updateProject((current) => ({ ...current, monthlySettlements: current.monthlySettlements.map((settlement) => settlement.id === id ? { ...settlement, ...updates } : settlement) }));
  };

  const deleteMonthlySettlement = (id: string) => {
    updateProject((current) => ({ ...current, monthlySettlements: current.monthlySettlements.filter((settlement) => settlement.id !== id) }));
  };

  const updateProjectTemplate = (projectType: ProjectType) => {
    updateProject((current) => switchProjectTemplate(current, projectType));
  };

  const addTask = (title: string, moduleId: ModuleId, status: string, income?: FinanceEntry) => {
    return updateProject((current) => income
      ? addTaskWithIncomeToProject(current, title, moduleId, status, income)
      : addTaskToProject(current, title, moduleId, status));
  };

  const addFinanceEntry = (type: TransactionType, entry: FinanceEntry, taskId?: string) => {
    return updateProject((current) => addFinanceEntryToProject(current, type, entry, taskId));
  };

  const deleteTask = (taskId: string) => {
    updateProject((current) => deleteTaskFromProject(current, taskId));
  };

  const updateTask = (taskId: string, updates: Partial<Task>) => {
    updateProject((current) => updateTaskInProject(current, taskId, updates));
  };

  const updatePlannedCloseDate = (value: string) => {
    updateProject((current) => ({ ...current, plannedCloseDate: cleanPlannedCloseDate(value) }));
  };

  const setTaskWaiting = (taskId: string, waiting: boolean) => {
    updateProject((current) => {
      const ids = new Set(current.waitingForClientTaskIds);
      if (waiting) ids.add(taskId);
      else ids.delete(taskId);
      return { ...current, waitingForClientTaskIds: ids.size ? [...ids] : undefined };
    });
  };

  return { project, loading, syncStatus, syncError, syncConflict, lastSyncedAt, lastSavedProject, retrySync, resolveConflict, renameProject, updateBudget, updateDefaultUnitPrice, closeMonth, setDeliveryDate, recordCoveredDelivery, updateSettlementBatch, reopenSettlementBatch, withdrawInvoice, addMonthlySettlement, updateMonthlySettlement, deleteMonthlySettlement, updateProjectTemplate, addTask, addFinanceEntry, deleteTask, updateTask, updatePlannedCloseDate, setTaskWaiting };
}
