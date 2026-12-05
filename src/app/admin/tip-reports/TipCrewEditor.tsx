'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { tipCrewEntries, tipCrewNames, tipReportRevision, tipStaffKey, type CapturedTipReport } from '@/lib/closing/tipReportModel';
import { calculateTipSplit, tipSplitRulesForCrew } from '@/lib/closing/tipSplit';
import { formatBusinessTimestamp } from '@/utils/dateUtils';

export default function TipCrewEditor({ report, people, timezone, onSaved, onSaving }: {
  report: CapturedTipReport; people: string[]; timezone: string;
  onSaved: (report: CapturedTipReport) => void; onSaving: (busy: boolean) => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string[] | null>(null);

  async function save(crew: string[], clearIncompatible = false) {
    if (busy || !crew.length) return;
    const rules = tipSplitRulesForCrew(report, crew);
    if (rules && !clearIncompatible) {
      try { calculateTipSplit({ ...report, crew }, rules); }
      catch { setConfirm(crew); setError(''); return; }
    }
    setBusy(true);
    onSaving(true);
    setError('');
    try {
      const response = await fetch('/api/staff/tip-reports', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'crew', date: report.date, shift: report.shift, revision: tipReportRevision(report), crew, clearIncompatible }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save the crew.');
      onSaved(data.report);
      if (crew.some(member => tipStaffKey(member) === tipStaffKey(name))) setName('');
      setConfirm(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save the crew.');
    } finally {
      setBusy(false);
      onSaving(false);
    }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selected = tipCrewNames(name);
    if (!selected || selected.length !== 1 || report.crew.length >= 12 ||
        report.crew.some(member => tipStaffKey(member) === tipStaffKey(selected[0]))) {
      setError('Enter one staff name that is not already on the shift.');
      return;
    }
    void save([...report.crew, selected[0]]);
  }

  return <div className="max-w-xl space-y-2">
    <ul className="divide-y rounded-md border" aria-label="Shift crew">
      {tipCrewEntries(report).map(entry => <li key={entry.name} className="flex items-center justify-between gap-2 p-2">
        <div className="min-w-0">
          <p className="break-words font-semibold">{entry.name}</p>
          <p className="text-xs text-muted-foreground">
            {entry.source === 'telegram' ? 'Confirmed in Telegram' : entry.source === 'admin' ? 'Added by admin' : 'Original report'} · <time dateTime={entry.addedAt}>{formatBusinessTimestamp(entry.addedAt, timezone)}</time>
          </p>
        </div>
        <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${entry.name}`} disabled={busy || Boolean(confirm) || report.crew.length < 2}
          onClick={() => void save(report.crew.filter(member => tipStaffKey(member) !== tipStaffKey(entry.name)))}>Remove</Button>
      </li>)}
    </ul>
    <form onSubmit={add} className="flex flex-wrap items-end gap-2">
      <label className="min-w-32 flex-1 space-y-1 text-sm">
        <span>Add FOH staff</span>
        <input list={id} value={name} disabled={busy || Boolean(confirm)} onChange={event => setName(event.target.value)}
          className="block min-h-11 w-full rounded-md border bg-background px-2 text-sm" />
      </label>
      <datalist id={id}>{people.filter(person => !report.crew.some(member => tipStaffKey(member) === tipStaffKey(person)))
        .map(person => <option key={tipStaffKey(person)} value={person} />)}</datalist>
      <Button type="submit" size="sm" variant="outline" className="min-h-11" disabled={busy || Boolean(confirm) || !name.trim()}>Add</Button>
    </form>
    {busy && <p role="status" className="text-sm text-muted-foreground">Updating crew…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {confirm && <div className="space-y-2 rounded-md border border-destructive/40 p-2">
      <p className="text-sm">The saved percentages no longer cover the pool with this crew. Apply the crew change and clear the split for review?</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void save(confirm, true)}>Update crew and clear split</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>Cancel</Button>
      </div>
    </div>}
  </div>;
}
