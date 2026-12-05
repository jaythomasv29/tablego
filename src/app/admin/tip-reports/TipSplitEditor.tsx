'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { formatTipMoney, tipReportRevision, type CapturedTipReport } from '@/lib/closing/tipReportModel';
import { calculateTipSplit, parseSplitPercent, type TipSplitPreview, type TipSplitRules } from '@/lib/closing/tipSplit';

const percentInput = 'min-h-11 w-[4.75rem] rounded-md border bg-background px-2 text-right text-sm tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring';

export default function TipSplitEditor({ report, startClear, onSaved, onSaving }: {
  report: CapturedTipReport; startClear: boolean; onSaved: (report: CapturedTipReport) => void; onSaving: (busy: boolean) => void;
}) {
  const id = useId();
  const saved = report.split;
  const [kitchen, setKitchen] = useState(saved ? String(saved.rules.kitchenBps / 100) : '10');
  const [staff, setStaff] = useState(() => report.crew.map((_, index) => {
    const bps = saved?.rules.staffBps[index];
    return bps === null || bps === undefined ? '' : String(bps / 100);
  }));
  const [thirdParty, setThirdParty] = useState(saved?.rules.includeThirdParty ?? true);
  const [serviceCharges, setServiceCharges] = useState(saved?.rules.includeServiceCharges ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(startClear);

  const kitchenBps = parseSplitPercent(kitchen);
  const invalidKitchen = kitchenBps === null || kitchenBps === 0;
  const invalidStaff = staff.map(value => value !== '' && parseSplitPercent(value) === null);
  const rules: TipSplitRules | null = invalidKitchen || invalidStaff.some(Boolean) ? null : {
    kitchenBps,
    staffBps: staff.map(value => value === '' ? null : parseSplitPercent(value)),
    includeThirdParty: thirdParty,
    includeServiceCharges: serviceCharges,
  };
  let preview: TipSplitPreview | null = null;
  let splitError = '';
  if (rules) {
    try { preview = calculateTipSplit(report, rules); }
    catch (problem) { splitError = problem instanceof Error ? problem.message : 'Could not calculate this split.'; }
  }

  const equal = staff.every(value => value === '');
  const changed = !saved || !rules || saved.rules.kitchenBps !== rules.kitchenBps ||
    saved.rules.includeThirdParty !== rules.includeThirdParty || saved.rules.includeServiceCharges !== rules.includeServiceCharges ||
    rules.staffBps.some((bps, index) => bps !== saved.rules.staffBps[index]);

  function preset() {
    setKitchen('10');
    setStaff(report.crew.map(() => ''));
  }

  async function update(action: 'split' | 'clear') {
    if (saving || (action === 'split' && (!rules || !preview || !changed))) return;
    setSaving(true);
    onSaving(true);
    setError('');
    try {
      const response = await fetch('/api/staff/tip-reports', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, date: report.date, shift: report.shift, revision: tipReportRevision(report), ...(action === 'split' ? { rules } : {}) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not update this split.');
      onSaved(data.report);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not update this split.');
    } finally {
      setSaving(false);
      onSaving(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update('split');
  }

  if (saved && confirmClear) return (
    <div className="space-y-3">
      <p className="text-sm">Clear the saved allocation for this shift? Its crew and recorded amounts stay on the report.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => setConfirmClear(false)}>Back to split</Button>
        <Button type="button" size="sm" variant="destructive" disabled={saving} onClick={() => void update('clear')}>
          {saving ? 'Clearing…' : 'Confirm clear'}
        </Button>
      </div>
    </div>
  );

  return (
    <form onSubmit={save} className="max-w-xl space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={equal && kitchenBps === 1000 ? 'default' : 'outline'} className="min-h-11" aria-pressed={equal && kitchenBps === 1000}
            disabled={saving} onClick={preset}>10% kitchen + equal</Button>
        </div>

        <fieldset className="rounded-md border px-2">
          <legend className="px-1 text-sm font-medium">Tip pool{preview ? ` · ${formatTipMoney(preview.poolCents)}` : ''}</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={thirdParty} disabled={saving}
              onChange={event => setThirdParty(event.target.checked)} />
            Include third-party tips
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={serviceCharges} disabled={saving}
              onChange={event => setServiceCharges(event.target.checked)} />
            Include service charges
          </label>
        </fieldset>

        <div className="space-y-1 rounded-md border bg-muted/40 p-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
            <label htmlFor={`${id}-kitchen`} className="text-sm font-medium">Kitchen cut</label>
            <div className="flex items-center gap-1">
              <input id={`${id}-kitchen`} aria-label="Kitchen percentage" inputMode="decimal" maxLength={6}
                aria-invalid={invalidKitchen} aria-describedby={invalidKitchen ? `${id}-kitchen-error` : undefined}
                className={percentInput} value={kitchen} disabled={saving}
                onChange={event => setKitchen(event.target.value)} />
              <span className="text-xs">%</span>
            </div>
            <span className="text-right text-sm font-semibold tabular-nums">{preview ? formatTipMoney(preview.kitchenCents) : '—'}</span>
          </div>
          {invalidKitchen && <p id={`${id}-kitchen-error`} className="text-xs text-destructive">Enter 0.01–100%.</p>}
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Front-of-house split</legend>
          <p id={`${id}-staff-help`} className="text-xs text-muted-foreground">
            Staff percentages apply after the kitchen cut. Leave a percentage blank to share the remainder equally.
          </p>
          {report.crew.map((name, index) => (
            <div key={name} className="space-y-1">
              <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
                <label htmlFor={`${id}-staff-${index}`} className="break-words text-sm font-semibold">{name}</label>
                <div className="flex items-center gap-1">
                  <input id={`${id}-staff-${index}`} aria-label={`${name}’s percentage`} inputMode="decimal" maxLength={6}
                    aria-invalid={invalidStaff[index]} aria-describedby={invalidStaff[index] ? `${id}-error-${index}` : `${id}-staff-help`}
                    placeholder="Auto" className={percentInput} value={staff[index]} disabled={saving}
                    onChange={event => {
                      const value = event.target.value;
                      setStaff(values => values.map((item, position) => position === index ? value : item));
                    }} />
                  <span className="text-xs">%</span>
                </div>
                <span className="text-right text-sm font-semibold tabular-nums">{preview ? formatTipMoney(preview.shares[index].cents) : '—'}</span>
              </div>
              {invalidStaff[index] && <p id={`${id}-error-${index}`} className="text-xs text-destructive">Enter 0–100 or leave blank for Auto.</p>}
            </div>
          ))}
        </fieldset>

        {splitError && <p role="alert" className="text-sm text-destructive">{splitError}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          {saved && <Button type="button" variant="outline" className="text-destructive" size="sm" disabled={saving}
            onClick={() => { setError(''); setConfirmClear(true); }}>Clear split</Button>}
          <Button type="submit" size="sm" disabled={!preview || saving || !changed}>{saving ? 'Saving…' : 'Save split'}</Button>
        </div>
    </form>
  );
}
