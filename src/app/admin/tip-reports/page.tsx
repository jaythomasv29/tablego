'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Banknote } from 'lucide-react';
import AdminLayout from '@/components/AdminLayout';
import { Button } from '@/components/ui/button';
import { tipReportRevision, type CapturedTipReport } from '@/lib/closing/tipReportModel';
import { filterTipReports, payPeriodFor, shiftTipDate, tipStaffKey, tipWeekdays, type TipDateRange, type TipShiftSchedule } from '@/lib/closing/tipPeriods';
import TipLedger from './TipLedger';
import useTipAmountSaves, { tipShiftKey } from './useTipAmountSaves';

type TipReportData = { range: TipDateRange; reports: CapturedTipReport[]; timezone: string; crew: string[]; schedule: TipShiftSchedule };
const inputClass = 'block min-h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring';

export default function TipReportsPage() {
  const [range, setRange] = useState<TipDateRange | null>(null);
  const [draft, setDraft] = useState<Partial<TipDateRange>>({});
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<TipReportData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [rangeError, setRangeError] = useState('');
  const [staffName, setStaffName] = useState('');
  const [weekday, setWeekday] = useState('');
  const [needsReview, setNeedsReview] = useState(false);
  const latestEdits = useRef(new Map<string, CapturedTipReport>());
  const amounts = useTipAmountSaves(updateReports);
  const unsettled = Object.entries(amounts.saves);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    setData(null);
    const query = range ? `?${new URLSearchParams(range)}` : '';
    fetch(`/api/staff/tip-reports${query}`, { signal: controller.signal })
      .then(async response => {
        const result = await response.json() as TipReportData & { error?: string };
        if (!response.ok) throw new Error(result.error || 'Could not load tip reports.');
        if (!controller.signal.aborted) setData({
          ...result,
          reports: result.reports.map(report => {
            const edited = latestEdits.current.get(tipShiftKey(report));
            return edited && tipReportRevision(edited) > tipReportRevision(report) ? edited : report;
          }),
        });
      })
      .catch(error => {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : 'Could not load tip reports.');
      });
    return () => controller.abort();
  }, [range, revision]);

  const active = data?.range ?? range;
  const start = draft.start ?? active?.start ?? '';
  const end = draft.end ?? active?.end ?? '';
  const staff = tipStaffKey(staffName);
  const people = new Map((data?.crew ?? []).map(name => [tipStaffKey(name), name]));
  for (const report of data?.reports ?? []) {
    for (const name of report.crew) people.set(tipStaffKey(name), name);
  }
  if (staff && !people.has(staff)) people.set(staff, staffName);
  const staffOptions = Array.from(people).sort((a, b) => a[1].localeCompare(b[1]));
  const filtered = filterTipReports(data?.reports ?? [], staff, weekday)
    .sort((a, b) => a.date.localeCompare(b.date) || Number(a.shift === 'dinner') - Number(b.shift === 'dinner'));

  function choose(next: TipDateRange | null) {
    setRange(next);
    setDraft({});
    setRangeError('');
    if (!next && !range) setRevision(value => value + 1);
  }

  function applyRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!start || !end || start > end) {
      setRangeError('Choose an end date on or after the start date.');
      return;
    }
    choose({ start, end });
  }

  function updateReports(updated: CapturedTipReport[]) {
    const updates = new Map(updated.map(report => [tipShiftKey(report), report]));
    updates.forEach((report, key) => latestEdits.current.set(key, report));
    setData(current => current ? {
      ...current,
      reports: current.reports.map(item => updates.get(tipShiftKey(item)) ?? item),
    } : current);
  }

  return (
    <AdminLayout>
      <main className="mx-auto min-w-0 max-w-screen-2xl space-y-4 p-3 sm:p-5">
        <header>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Banknote aria-hidden="true" className="size-6 shrink-0 text-primary" />Tip reports</h1>
          <p className="mt-1 text-sm text-muted-foreground">Review tips for payroll. Staff log shifts in Telegram with /tips, /closing, or /report.</p>
        </header>

        <section aria-label="Pay period and filters" className="space-y-2 rounded-lg border bg-card p-3">
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="sm" variant="outline" disabled={!active} onClick={() => active && choose(payPeriodFor(shiftTipDate(active.start, -1)))}>Previous period</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => choose(null)}>Current period</Button>
            <Button type="button" size="sm" variant="outline" disabled={!active} onClick={() => active && choose(payPeriodFor(shiftTipDate(active.end, 1)))}>Next period</Button>
            <Button type="button" size="sm" variant="outline" disabled={!active} onClick={() => active && choose(payPeriodFor(active.start, 'first'))}>1–15</Button>
            <Button type="button" size="sm" variant="outline" disabled={!active} onClick={() => active && choose(payPeriodFor(active.start, 'second'))}>16–month end</Button>
          </div>
          <div className="flex flex-wrap items-end gap-2 lg:gap-4">
            <form onSubmit={applyRange} className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 space-y-1 text-xs font-medium">
                <span>Start date</span>
                <input type="date" required value={start} onChange={event => setDraft(value => ({ ...value, start: event.target.value }))} className={inputClass} />
              </label>
              <label className="min-w-0 space-y-1 text-xs font-medium">
                <span>End date</span>
                <input type="date" required value={end} onChange={event => setDraft(value => ({ ...value, end: event.target.value }))} className={inputClass} />
              </label>
              <Button type="submit" size="sm" className="min-h-10">Apply range</Button>
            </form>
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 text-xs font-medium">
                <span>FOH staff</span>
                <select value={staff} onChange={event => setStaffName(people.get(event.target.value) ?? '')} className={inputClass}>
                  <option value="">All staff</option>
                  {staffOptions.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-xs font-medium">
                <span>Day of week</span>
                <select value={weekday} onChange={event => setWeekday(event.target.value)} className={inputClass}>
                  <option value="">All days</option>
                  {tipWeekdays.map(day => <option key={day}>{day}</option>)}
                </select>
              </label>
              <Button type="button" size="sm" variant={needsReview ? 'default' : 'outline'} className="min-h-10"
                aria-pressed={needsReview} onClick={() => setNeedsReview(value => !value)}>Needs review</Button>
              <Button type="button" size="sm" variant="outline" className="min-h-10" onClick={() => setRevision(value => value + 1)}>Refresh</Button>
            </div>
          </div>
          {rangeError && <p role="alert" className="text-sm text-destructive">{rangeError}</p>}
          {data && <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-live="polite">
            <span className="font-medium">Viewing</span>
            <span className="rounded bg-muted px-2 py-1">{data.range.start} to {data.range.end}</span>
            <span className={`rounded px-2 py-1 ${staff ? 'bg-primary/15 font-semibold' : 'bg-muted'}`}>FOH · {staffName || 'All staff'}</span>
            <span className={`rounded px-2 py-1 ${weekday ? 'bg-primary/15 font-semibold' : 'bg-muted'}`}>Day · {weekday || 'All days'}</span>
            {needsReview && <span className="rounded bg-primary/15 px-2 py-1 font-semibold">Missing reports and unsplit shifts</span>}
            {(staff || weekday || needsReview) && <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs"
              onClick={() => { setStaffName(''); setWeekday(''); setNeedsReview(false); }}>Clear filters</Button>}
          </div>}
        </section>

        <p role="status" className="sr-only">{unsettled.some(([, save]) => save.saving) ? 'Saving amounts…' : ''}</p>
        {unsettled.filter(([, save]) => save.error).map(([key, save]) => <div key={key} className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 p-2 text-sm">
          <p role="alert"><strong className="capitalize">{save.report.date} {save.report.shift}</strong> · {save.error}</p>
          {save.conflict ? <Button type="button" size="sm" variant="outline" onClick={() => {
            amounts.discard(key);
            setRevision(value => value + 1);
          }}>Discard edit and reload</Button> : <Button type="button" size="sm" variant="outline" onClick={() => amounts.retry(key)}>Retry save</Button>}
        </div>)}
        {loadError ? <p role="alert" className="text-sm text-destructive">{loadError}</p> : !data ? <p role="status">Loading tip reports…</p> : (
          <TipLedger key={`${data.range.start}-${data.range.end}-${staff}-${weekday}-${needsReview}`} reports={filtered} range={data.range} timezone={data.timezone}
            schedule={data.schedule} amounts={amounts} people={staffOptions.map(([, name]) => name)}
            staff={staff} staffName={staffName} weekday={weekday} needsReview={needsReview} onUpdated={updateReports} />
        )}
      </main>
    </AdminLayout>
  );
}
