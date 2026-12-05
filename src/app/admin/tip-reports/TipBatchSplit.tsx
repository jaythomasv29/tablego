'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { formatTipMoney, tipReportRevision, type CapturedTipReport } from '@/lib/closing/tipReportModel';
import { calculateTipSplit, parseSplitPercent } from '@/lib/closing/tipSplit';

export default function TipBatchSplit({ reports, onSaved, onCancel, onSaving }: {
  reports: CapturedTipReport[]; onSaved: (reports: CapturedTipReport[]) => void; onCancel: () => void; onSaving: (busy: boolean) => void;
}) {
  const [kitchen, setKitchen] = useState('10');
  const [thirdParty, setThirdParty] = useState(true);
  const [serviceCharges, setServiceCharges] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const bps = parseSplitPercent(kitchen);
  const rules = bps ? { kitchenBps: bps, includeThirdParty: thirdParty, includeServiceCharges: serviceCharges } : null;
  let calculationError = '';
  let totalKitchen = 0, totalFront = 0;
  if (rules) {
    try {
      for (const report of reports) {
        const split = calculateTipSplit(report, { ...rules, staffBps: report.crew.map(() => null) });
        totalKitchen += split.kitchenCents;
        totalFront += split.frontCents;
      }
    } catch (problem) {
      calculationError = problem instanceof Error ? problem.message : 'Could not calculate the selected splits.';
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rules || calculationError || busy || !reports.length) return;
    setBusy(true);
    onSaving(true);
    setError('');
    try {
      const response = await fetch('/api/staff/tip-reports', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules, shifts: reports.map(report => ({ date: report.date, shift: report.shift, revision: tipReportRevision(report) })) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the selected splits.');
      onSaved(result.reports);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save the selected splits.');
    } finally {
      setBusy(false);
      onSaving(false);
    }
  }

  return <form onSubmit={save} className="space-y-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="flex min-h-11 items-center gap-2 text-sm">
        Kitchen %
        <input value={kitchen} onChange={event => setKitchen(event.target.value)} inputMode="decimal" maxLength={6}
          className="min-h-11 w-20 rounded-md border bg-background px-2" disabled={busy} />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={thirdParty} onChange={event => setThirdParty(event.target.checked)} disabled={busy} />Include third-party tips
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={serviceCharges} onChange={event => setServiceCharges(event.target.checked)} disabled={busy} />Include service charges
      </label>
    </div>
    {!rules && <p className="text-sm text-destructive">Enter a kitchen percentage from 0.01 to 100.</p>}
    {rules && !calculationError && <p className="text-sm" aria-live="polite">Kitchen {formatTipMoney(totalKitchen)} · FOH {formatTipMoney(totalFront)}</p>}
    {(error || calculationError) && <p role="alert" className="text-sm text-destructive">{error || calculationError}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" size="sm" disabled={busy || !rules || Boolean(calculationError)}>{busy ? 'Saving…' : 'Save selected splits'}</Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}
