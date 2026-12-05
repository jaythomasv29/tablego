'use client';

import { useEffect, useRef, useState } from 'react';
import { tipReportAmounts, tipReportRevision, type CapturedTipReport, type TipAmounts } from '@/lib/closing/tipReportModel';

type AmountField = keyof TipAmounts;
type AmountSave = {
  report: CapturedTipReport;
  changes: Partial<TipAmounts>;
  saving: boolean;
  error?: string;
  conflict?: boolean;
};
export type TipAmountSaves = ReturnType<typeof useTipAmountSaves>;

export const tipShiftKey = ({ date, shift }: Pick<CapturedTipReport, 'date' | 'shift'>) => `${date}-${shift}`;

export default function useTipAmountSaves(onSaved: (reports: CapturedTipReport[]) => void) {
  const jobs = useRef(new Map<string, AmountSave>());
  const [saves, setSaves] = useState<Record<string, AmountSave>>({});

  function publish(key: string, job?: AmountSave) {
    setSaves(current => {
      const next = { ...current };
      if (job) next[key] = { ...job, changes: { ...job.changes } };
      else delete next[key];
      return next;
    });
  }

  useEffect(() => {
    function preventUnsavedExit(event: BeforeUnloadEvent) {
      if (!jobs.current.size) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', preventUnsavedExit);
    return () => window.removeEventListener('beforeunload', preventUnsavedExit);
  }, []);

  async function save(key: string, job: AmountSave) {
    if (job.saving || job.conflict) return;
    job.saving = true;
    job.error = undefined;
    publish(key, job);
    try {
      while (Object.keys(job.changes).length) {
        const amounts = { ...tipReportAmounts(job.report), ...job.changes };
        const response = await fetch('/api/staff/tip-reports', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'amounts', date: job.report.date, shift: job.report.shift,
            revision: tipReportRevision(job.report), amounts }),
        });
        const result = await response.json();
        if (!response.ok) {
          job.conflict = response.status === 409;
          throw new Error(job.conflict ? 'This shift changed elsewhere. Reload it before re-entering these amounts.' :
            result.error || 'Could not save these amounts.');
        }
        job.report = result.report;
        for (const field of Object.keys(job.changes) as AmountField[]) {
          if (job.changes[field] === job.report[field]) delete job.changes[field];
        }
        onSaved([job.report]);
      }
      jobs.current.delete(key);
      publish(key);
    } catch (problem) {
      job.saving = false;
      job.error = problem instanceof Error ? problem.message : 'Could not save these amounts.';
      publish(key, job);
    }
  }

  function commit(report: CapturedTipReport, field: AmountField, cents: number) {
    const key = tipShiftKey(report);
    const job = jobs.current.get(key) ?? { report, changes: {}, saving: false };
    if (job.conflict || cents === (job.changes[field] ?? job.report[field])) return;
    job.changes[field] = cents;
    jobs.current.set(key, job);
    publish(key, job);
    if (!job.error) void save(key, job);
  }

  function retry(key: string) {
    const job = jobs.current.get(key);
    if (job) void save(key, job);
  }

  function discard(key: string) {
    if (jobs.current.get(key)?.saving) return;
    jobs.current.delete(key);
    publish(key);
  }

  return { saves, commit, retry, discard };
}
