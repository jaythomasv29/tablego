'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Banknote, CalendarDays, FileText } from 'lucide-react';
import AdminLayout from '@/components/AdminLayout';
import { Button } from '@/components/ui/button';
import { formatTipMoney, type CapturedTipReport, type TipSource } from '@/lib/closing/tipReportModel';
import { formatReadableDatePST } from '@/utils/dateUtils';

type TipReportData = { today: string; date: string; sources: TipSource[]; reports: CapturedTipReport[] };

function Amounts({ report }: { report: TipSource | CapturedTipReport }) {
  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <div className="rounded-lg border bg-background p-3">
        <dt className="text-sm text-muted-foreground">Square tips</dt>
        <dd className="mt-1 font-semibold tabular-nums">{formatTipMoney(report.tipsCents)}</dd>
      </div>
      <div className="rounded-lg border bg-background p-3">
        <dt className="text-sm text-muted-foreground">Service charges</dt>
        <dd className="mt-1 font-semibold tabular-nums">{formatTipMoney(report.serviceChargesCents)}</dd>
      </div>
      <div className="rounded-lg border bg-background p-3">
        <dt className="text-sm text-muted-foreground">Third-party tips</dt>
        <dd className="mt-1 font-semibold tabular-nums">{'thirdPartyCents' in report ? formatTipMoney(report.thirdPartyCents) : 'Awaiting confirmation'}</dd>
      </div>
    </dl>
  );
}

export default function TipReportsPage() {
  const [date, setDate] = useState('');
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<TipReportData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    setData(null);
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    fetch(`/api/staff/tip-reports${query}`, { signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not load tip reports.');
        if (!controller.signal.aborted) setData(result);
      })
      .catch(error => {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : 'Could not load tip reports.');
      });
    return () => controller.abort();
  }, [date, revision]);

  async function importReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setImportError('');
    setNotice('');
    try {
      const response = await fetch('/api/staff/tip-reports', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not import the Square report.');
      setText('');
      setDate(result.date);
      setRevision(value => value + 1);
      setNotice(`Square report available. Send /tips ${result.shift} ${result.date} in Telegram to confirm and save.`);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'Could not import the Square report.');
    } finally {
      setBusy(false);
    }
  }

  const selectedDate = date || data?.date || '';
  return (
    <AdminLayout>
      <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-8">
        <header className="space-y-3">
          <div className="flex items-center gap-3">
            <Banknote aria-hidden="true" className="h-7 w-7 shrink-0 text-primary" />
            <h1 className="text-3xl font-semibold tracking-tight">Tip reports</h1>
          </div>
          <p className="text-sm text-muted-foreground">Review captured shift amounts and front-of-house crews. Crew allocations and the kitchen pot are pending split rules.</p>
        </header>

        <section aria-label="Choose report date" className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
            <span className="flex items-center gap-2"><CalendarDays aria-hidden="true" className="h-4 w-4" />Restaurant date</span>
            <input type="date" aria-label="Restaurant date" value={selectedDate} max={data?.today}
              onChange={event => setDate(event.target.value)}
              className="min-h-11 max-w-full rounded-md border bg-background px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" />
          </label>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => { setDate(''); setRevision(value => value + 1); }}>Today</Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setRevision(value => value + 1)}>Refresh</Button>
        </section>

        {loadError ? <p role="alert" className="text-sm text-destructive">{loadError}</p> : !data ? <p role="status">Loading tip reports…</p> : (
          <section aria-labelledby="shift-tip-reports" className="space-y-3">
            <h2 id="shift-tip-reports" className="text-lg font-semibold">{formatReadableDatePST(data.date)}</h2>
            {!data.sources.length && !data.reports.length && <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">No tip reports for this date. Start one with /tips in Telegram.</p>}
            {(['lunch', 'dinner'] as const).map(shift => {
              const saved = data.reports.find(report => report.shift === shift);
              const source = saved || data.sources.find(report => report.shift === shift);
              if (!source) return null;
              return (
                <article className="space-y-4 rounded-xl border bg-card p-4 sm:p-5" key={shift}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold capitalize">{shift}</h3>
                      <p className="text-sm text-muted-foreground">{'period' in source ? `${source.period.startTime} – ${source.period.endTime} ${source.period.timezone}` : 'Entered in Telegram'}</p>
                    </div>
                    <span className="rounded-md border bg-background px-2 py-1 text-xs font-medium">{saved ? 'Saved · Allocations pending' : 'Awaiting Telegram confirmation'}</span>
                  </div>
                  <Amounts report={source} />
                  {saved ? <div><p className="text-sm font-medium">Confirmed crew</p><p className="mt-1 break-words text-sm">{saved.crew.join(', ')}</p></div> :
                    <p className="text-sm text-muted-foreground">To save this report, send <code className="break-words text-foreground">/tips {shift} {source.date}</code> in Telegram.</p>}
                </article>
              );
            })}
          </section>
        )}

        <section aria-labelledby="import-square-title" className="rounded-xl border bg-card p-4 sm:p-5">
          <h2 id="import-square-title" className="flex items-center gap-2 text-lg font-semibold"><FileText aria-hidden="true" className="h-5 w-5" />Import a Square report <span className="text-sm font-normal text-muted-foreground">(optional)</span></h2>
          <form onSubmit={importReport} className="mt-4 space-y-3">
            <label htmlFor="square-report-text" className="block text-sm font-medium">Square shift report text</label>
            <p id="square-report-help" className="text-sm text-muted-foreground">Copy the report from the Square email. Include the report date, time window, and SALES section. Import lunch and dinner separately.</p>
            <textarea id="square-report-text" rows={6} maxLength={40000} required value={text}
              onChange={event => setText(event.target.value)} aria-describedby={importError ? 'square-report-help square-import-error' : 'square-report-help'}
              aria-invalid={Boolean(importError)} className="block w-full rounded-md border bg-background p-3 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" />
            {importError && <p id="square-import-error" role="alert" className="text-sm text-destructive">{importError}</p>}
            {notice && <p role="status" className="text-sm">{notice}</p>}
            <Button type="submit" disabled={busy} className="min-h-11">{busy ? 'Importing…' : 'Import Square report'}</Button>
          </form>
        </section>
      </main>
    </AdminLayout>
  );
}
