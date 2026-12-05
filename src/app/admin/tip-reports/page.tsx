'use client';

import { useEffect, useState } from 'react';
import { Banknote, CalendarDays } from 'lucide-react';
import AdminLayout from '@/components/AdminLayout';
import { Button } from '@/components/ui/button';
import { formatTipMoney, type CapturedTipReport } from '@/lib/closing/tipReportModel';
import { formatReadableDatePST } from '@/utils/dateUtils';

type TipReportData = { today: string; date: string; reports: CapturedTipReport[] };

function Amounts({ report }: { report: CapturedTipReport }) {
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
        <dd className="mt-1 font-semibold tabular-nums">{formatTipMoney(report.thirdPartyCents)}</dd>
      </div>
    </dl>
  );
}

export default function TipReportsPage() {
  const [date, setDate] = useState('');
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<TipReportData | null>(null);
  const [loadError, setLoadError] = useState('');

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

  const selectedDate = date || data?.date || '';
  return (
    <AdminLayout>
      <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-8">
        <header className="space-y-3">
          <div className="flex items-center gap-3">
            <Banknote aria-hidden="true" className="h-7 w-7 shrink-0 text-primary" />
            <h1 className="text-3xl font-semibold tracking-tight">Tip reports</h1>
          </div>
          <p className="text-sm text-muted-foreground">Review saved shift amounts and front-of-house crews. To enter a new report, send /tips in Telegram.</p>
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
            {!data.reports.length && <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">No tip reports for this date. Start one with /tips in Telegram.</p>}
            {data.reports.map(report => (
              <article className="space-y-4 rounded-xl border bg-card p-4 sm:p-5" key={report.shift}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold capitalize">{report.shift}</h3>
                    <p className="text-sm text-muted-foreground">{'period' in report ? `${report.period.startTime} – ${report.period.endTime} ${report.period.timezone}` : 'Entered in Telegram'}</p>
                  </div>
                  <span className="rounded-md border bg-background px-2 py-1 text-xs font-medium">Saved · Allocations pending</span>
                </div>
                <Amounts report={report} />
                <div>
                  <p className="text-sm font-medium">Confirmed crew</p>
                  <p className="mt-1 break-words text-sm">{report.crew.join(', ')}</p>
                </div>
              </article>
            ))}
          </section>
        )}

      </main>
    </AdminLayout>
  );
}
