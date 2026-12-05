'use client';

import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { drawerDenominations } from '@/lib/closing/cashDrawer';
import { shiftTipsCsv, staffTipsCsv } from '@/lib/closing/tipCsv';
import { formatTipMoney, tipStaffKey, type CapturedTipReport } from '@/lib/closing/tipReportModel';
import { sumTipReports, tipDates, tipDayCount, tipReportIsMissing, tipWeekday, type TipDateRange, type TipShiftSchedule } from '@/lib/closing/tipPeriods';
import { restaurantClock } from '@/lib/reservations/availability';
import { formatBusinessTimestamp } from '@/utils/dateUtils';
import TipAmountCell, { tipAmountFields } from './TipAmountCell';
import TipBatchSplit from './TipBatchSplit';
import TipCrewEditor from './TipCrewEditor';
import TipSplitEditor from './TipSplitEditor';
import { tipShiftKey as shiftKey, type TipAmountSaves } from './useTipAmountSaves';

const daysPerPage = 31;
const shiftsPerPage = daysPerPage * 2;
const shifts = ['lunch', 'dinner'] as const;
const shortDate = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dateLabel = (day: string) => shortDate.format(new Date(day + 'T12:00:00Z'));
const amountClass = 'whitespace-nowrap border-l px-3 py-2 text-right tabular-nums';
const headings = ['Date', 'Shift', 'Report', 'FOH crew', ...tipAmountFields.map(([, label]) => label), 'Total tips'];
const editorTabs = [['crew', 'Crew'], ['drawer', 'Cash drawer']] as const;
type EditorTab = typeof editorTabs[number][0];
type SplitModal = { kind: 'batch' } | { kind: 'shift'; key: string; clear: boolean };

function crewHues(people: string[]) {
  const names = Array.from(new Set(people.map(tipStaffKey))).sort();
  const occupied = new Set<number>();
  return new Map(names.map(name => {
    const hash = Array.from(name).reduce((value, letter) => Math.imul(value ^ letter.codePointAt(0)!, 16777619), 2166136261);
    let hue = (hash >>> 0) % 360;
    while (occupied.has(hue) && occupied.size < 360) hue = (hue + 47) % 360;
    occupied.add(hue);
    return [name, hue];
  }));
}

function staffShare(report: CapturedTipReport, staff: string) {
  return report.split?.shares.find(share => tipStaffKey(share.name) === staff)?.cents;
}

function downloadCsv(name: string, content: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Drawer({ closing }: { closing: NonNullable<CapturedTipReport['closing']> }) {
  const variance = closing.countedCents - closing.targetCents;
  return <div className="space-y-2 text-sm">
    <p>Counted <strong>{formatTipMoney(closing.countedCents)}</strong> · Target {formatTipMoney(closing.targetCents)} · {variance === 0 ? 'Balanced' : `${formatTipMoney(Math.abs(variance))} ${variance < 0 ? 'short' : 'over'}`}</p>
    <p className="text-muted-foreground">Staff answered {closing.atTarget ? 'at target' : 'off target'}.</p>
    <ul className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums" aria-label="Cash count">
      {drawerDenominations.flatMap(([denomination], index) => closing.count[index] ?
        [<li key={denomination}>{denomination === '1c' ? '$1 coin' : `$${denomination}`} × {closing.count[index]}</li>] : [])}
    </ul>
  </div>;
}

function LedgerTotals({ reports, staff, staffName }: { reports: CapturedTipReport[]; staff: string; staffName: string }) {
  const totals = sumTipReports(reports);
  const splits = reports.flatMap(report => report.split ? [report.split] : []);
  const saved = reports.reduce((sum, report) => sum + (staffShare(report, staff) ?? 0), 0);
  const summary = [
    ...(staff ? [[`${staffName} · saved tips`, splits.length ? formatTipMoney(saved) : '—']] : []),
    ['Total shift tips', formatTipMoney(totals.tipsCents + totals.thirdPartyCents)],
    ['Service charges', formatTipMoney(totals.serviceChargesCents)],
    ...(!staff && splits.length ? [
      ['Kitchen allocated', formatTipMoney(splits.reduce((sum, split) => sum + split.kitchenCents, 0))],
      ['FOH allocated', formatTipMoney(splits.reduce((sum, split) => sum + split.frontCents, 0))],
    ] : []),
    [staff ? 'Shifts worked' : 'Reports', String(reports.length)],
    ['Splits pending', String(reports.length - splits.length)],
  ];
  return <dl className="flex flex-wrap divide-x overflow-hidden rounded-lg border bg-card" aria-label="Filtered totals" aria-live="polite">
    {summary.map(([label, amount]) => <div key={label} className="flex-1 basis-32 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{amount}</dd>
    </div>)}
  </dl>;
}

export default function TipLedger({ reports, range, timezone, schedule, amounts, people, staff, staffName, weekday, needsReview, onUpdated }: {
  reports: CapturedTipReport[]; range: TipDateRange; timezone: string; people: string[];
  schedule: TipShiftSchedule; amounts: TipAmountSaves;
  staff: string; staffName: string; weekday: string; needsReview: boolean; onUpdated: (reports: CapturedTipReport[]) => void;
}) {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [editor, setEditor] = useState<{ key: string; tab: EditorTab } | null>(null);
  const [crewSaving, setCrewSaving] = useState(false);
  const [modal, setModal] = useState<SplitModal | null>(null);
  const [modalSaving, setModalSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [clock, setClock] = useState(() => restaurantClock(timezone));
  const modalOpener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(restaurantClock(timezone)), 15_000);
    return () => window.clearInterval(timer);
  }, [timezone]);
  const hues = crewHues(people);
  const visibleReports = needsReview ? reports.filter(report => !report.split) : reports;
  const pageCount = Math.max(1, staff ? Math.ceil(visibleReports.length / shiftsPerPage) : Math.ceil(tipDayCount(range) / daysPerPage));
  const currentPage = Math.min(page, pageCount - 1);
  const byShift = new Map(reports.map(report => [shiftKey(report), report]));
  const pageRows = staff
    ? visibleReports.slice(currentPage * shiftsPerPage, (currentPage + 1) * shiftsPerPage)
      .map(report => ({ date: report.date, shift: report.shift, report, missing: false }))
    : tipDates(range, currentPage * daysPerPage, daysPerPage).filter(date => !weekday || tipWeekday(date) === weekday)
      .flatMap(date => shifts.map(shift => {
        const report = byShift.get(shiftKey({ date, shift }));
        return { date, shift, report, missing: !report && tipReportIsMissing(date, shift, schedule, clock.date, clock.minutes) };
      }));
  const rows = needsReview ? pageRows.filter(row => row.missing || (row.report && !row.report.split)) : pageRows;
  const pending = rows.flatMap(({ report }) => report && !report.split && !amounts.saves[shiftKey(report)] ? [report] : []);
  const batchReports = pending.filter(report => selected.includes(shiftKey(report)));
  const splitReport = modal?.kind === 'shift' ? byShift.get(modal.key) : undefined;
  const unsettled = visibleReports.some(report => amounts.saves[shiftKey(report)]);

  function changePage(next: number) {
    setPage(next);
    setSelected([]);
    setEditor(null);
    setNotice('');
  }

  function changeSelection(keys: string[]) {
    setSelected(keys);
    setNotice('');
  }

  function edit(key: string, tab: EditorTab) {
    setEditor({ key, tab });
    setNotice('');
  }

  function openSplit(next: SplitModal, trigger: HTMLButtonElement) {
    modalOpener.current = trigger;
    setEditor(null);
    setNotice('');
    setModal(next);
  }

  function saveShift(report: CapturedTipReport, message: string) {
    onUpdated([report]);
    setSelected(keys => keys.filter(key => key !== shiftKey(report)));
    setNotice(message);
  }

  return <section className="min-w-0 space-y-3" aria-label="Pay period ledger">
    <LedgerTotals reports={visibleReports} staff={staff} staffName={staffName} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={!pending.length} onClick={() => changeSelection(pending.map(shiftKey))}>Select unsplit ({pending.length})</Button>
        <Button type="button" size="sm" disabled={!batchReports.length || crewSaving} onClick={event => openSplit({ kind: 'batch' }, event.currentTarget)}>
          {batchReports.length ? `Split selected (${batchReports.length})` : 'Split selected'}
        </Button>
        {!!batchReports.length && <Button type="button" size="sm" variant="ghost" onClick={() => changeSelection([])}>Clear selection</Button>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={!visibleReports.length || unsettled} onClick={() => downloadCsv(
          `thaiphoon-shift-tips-${range.start}-to-${range.end}.csv`, shiftTipsCsv(visibleReports, timezone))}>Export shifts CSV</Button>
        <Button type="button" size="sm" variant="outline" disabled={!visibleReports.length || unsettled} onClick={() => downloadCsv(
          `thaiphoon-staff-tips-${range.start}-to-${range.end}.csv`, staffTipsCsv(visibleReports, timezone, staff))}>Export staff CSV</Button>
      </div>
    </div>
    <Dialog open={Boolean(modal)} onOpenChange={open => { if (!open && !modalSaving) setModal(null); }}>
      {modal && <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!modalSaving}
        onCloseAutoFocus={event => { if (modalOpener.current?.isConnected) { event.preventDefault(); modalOpener.current.focus(); } }}>
        <DialogHeader className="pr-6">
          <DialogTitle>{modal.kind === 'batch' ? `Split ${batchReports.length} selected ${batchReports.length === 1 ? 'shift' : 'shifts'}` :
            modal.clear ? 'Clear tip split' : 'Tip split'}</DialogTitle>
          <DialogDescription>{splitReport ? `${dateLabel(splitReport.date)} · ${splitReport.shift === 'lunch' ? 'Lunch' : 'Dinner'}` :
            'Apply the kitchen cut to each shift, then divide its balance among the recorded crew.'}</DialogDescription>
        </DialogHeader>
        {modal.kind === 'batch' && !!batchReports.length && <TipBatchSplit reports={batchReports} onSaving={setModalSaving}
          onCancel={() => setModal(null)} onSaved={updated => {
            onUpdated(updated);
            setModal(null);
            setSelected([]);
            setNotice(`Saved ${updated.length} ${updated.length === 1 ? 'split' : 'splits'}.`);
          }} />}
        {modal.kind === 'shift' && splitReport && <TipSplitEditor report={splitReport} startClear={modal.clear} onSaving={setModalSaving}
          onSaved={updated => {
            setModal(null);
            saveShift(updated, updated.split ? 'Tip split saved.' : 'Tip split cleared.');
          }} />}
      </DialogContent>}
    </Dialog>
    {notice && <p role="status" className="text-sm font-medium">{notice}</p>}
    {rows.length ? <>
      <p className="text-xs text-muted-foreground">Edit amounts in the grid. Enter or Tab saves the amount. Esc cancels the cell edit.</p>
      <div className="max-h-[68vh] overflow-auto rounded-lg border bg-card" role="region" aria-label="Shift tip records" tabIndex={0}>
      <table className="w-full min-w-[65rem] border-separate border-spacing-0 text-sm">
        <caption className="sr-only">Shift tip records. Amounts in US dollars. Total tips combines Square and third-party tips.</caption>
        <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
          <tr className="[&>th]:border-b [&>th]:px-3 [&>th]:py-2">
            <th scope="col"><span className="sr-only">Select</span></th>
            {headings.map((heading, index) => <th scope="col" key={heading} className={index >= 4 ? 'whitespace-nowrap border-l text-right font-medium' : 'whitespace-nowrap text-left font-medium'}>{heading}</th>)}
            <th scope="col" className="whitespace-nowrap border-l text-left font-medium">{staff ? `${staffName} share` : 'Tip split'}</th>
            <th scope="col" className="text-left font-medium">Edit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const { date, shift, report, missing } = row;
            const key = shiftKey(row);
            const active = editor?.key === key ? editor.tab : null;
            const share = report && staff ? staffShare(report, staff) : undefined;
            const isToday = date === clock.date;
            const save = amounts.saves[key];
            const selectedRow = selected.includes(key) && !save && !report?.split;
            const stamp = report?.telegramAt || report?.recordedAt;
            const label = `${dateLabel(date)} ${shift}`;
            const displayed = report ? { ...report, ...save?.changes } : undefined;
            return <Fragment key={key}>
              <tr className={`[&>td]:border-b [&>th]:border-b ${isToday ? 'bg-primary/10' : selectedRow ? 'bg-primary/5' : report ? 'hover:bg-muted/50' : 'text-muted-foreground'}`}>
                <td className="px-3 py-2">
                  {report && !report.split && <input type="checkbox" className="size-4 accent-primary" aria-label={`Select ${label}`}
                    checked={selectedRow} disabled={Boolean(save)} onChange={() => changeSelection(selectedRow ? selected.filter(item => item !== key) : [...selected, key])} />}
                </td>
                <th scope="row" className={`whitespace-nowrap border-l-2 px-2 py-2 text-left font-medium ${isToday ? 'border-l-primary' : 'border-l-transparent'}`}>
                  <time dateTime={date} aria-current={isToday ? 'date' : undefined}>{dateLabel(date)}</time>
                  {isToday && <span className="ml-1 text-xs font-semibold text-primary">Today</span>}
                </th>
                <td className="px-3 py-2 capitalize">{shift}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">
                  {stamp && <><time dateTime={stamp} className="block tabular-nums">{formatBusinessTimestamp(stamp, timezone)}</time>
                    <span className="text-muted-foreground">{report?.telegramAt ? 'Telegram' : 'Report saved'}</span></>}
                  {missing && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-900 dark:text-amber-200">Missing</span>}
                </td>
                <td className="min-w-32 px-3 py-2">
                  {report && <ul className="flex flex-wrap gap-1" aria-label="FOH crew">
                    {report.crew.map(name => <li key={name} style={{ '--crew-hue': hues.get(tipStaffKey(name)) ?? 0 } as CSSProperties}
                      className={`break-words rounded-full bg-[hsl(var(--crew-hue)_72%_48%_/_0.18)] px-2 py-0.5 text-xs font-semibold text-foreground ${tipStaffKey(name) === staff ? 'ring-1 ring-primary' : ''}`}>
                      <span aria-hidden="true" className="mr-1 inline-block size-1.5 rounded-full bg-[hsl(var(--crew-hue)_68%_46%)]" />{name}
                    </li>)}
                  </ul>}
                </td>
                {tipAmountFields.map(([field, title]) => report && displayed ?
                  <TipAmountCell key={field} cents={displayed[field]} field={field} label={`${label} ${title}`}
                    disabled={Boolean(active || save?.conflict)} onCommit={value => amounts.commit(report, field, value)} /> :
                  <td key={field} className={amountClass} />)}
                <td className={`${amountClass} relative font-semibold`}>{displayed && formatTipMoney(displayed.tipsCents + displayed.thirdPartyCents)}
                  {save && <span className={`absolute right-0.5 top-1.5 size-1.5 rounded-full ${save.error ? 'bg-destructive' : 'bg-primary motion-safe:animate-pulse'}`}
                    role="img" aria-label={save.error ? 'Unsaved' : 'Saving'} title={save.error ? 'Unsaved' : 'Saving'} />}
                </td>
                <td className="whitespace-nowrap border-l px-3 py-1">
                  {report && <div className="flex items-center gap-1"><Button type="button" size="sm" variant={report.split ? 'ghost' : 'outline'} className="h-8 tabular-nums" disabled={Boolean(save) || crewSaving}
                    aria-label={`${report.split ? 'View split for' : 'Split tips for'} ${label}`}
                    onClick={event => openSplit({ kind: 'shift', key, clear: false }, event.currentTarget)}>
                    {share !== undefined ? formatTipMoney(share) : report.split ? 'Saved' : staff ? 'Pending' : 'Split tips'}
                  </Button>
                  {report.split && <Button type="button" size="sm" variant="ghost" className="h-8 px-1.5 text-destructive"
                    aria-label={`Clear split for ${label}`} disabled={Boolean(save) || crewSaving}
                    onClick={event => openSplit({ kind: 'shift', key, clear: true }, event.currentTarget)}>Clear</Button>}
                  </div>}
                </td>
                <td className="px-3 py-1">
                  {report && <Button type="button" size="sm" variant="ghost" className="h-8" aria-label={`Edit crew for ${label}`} disabled={Boolean(save) || crewSaving}
                    aria-expanded={Boolean(active)} aria-controls={active ? `tip-edit-${key}` : undefined}
                    onClick={() => { if (active) setEditor(null); else edit(key, 'crew'); }}>
                    {active ? 'Close' : 'Crew'}
                  </Button>}
                </td>
              </tr>
              {report && active && <tr id={`tip-edit-${key}`}>
                <td colSpan={11} className="border-b bg-muted/30 p-3">
                  <div className="inline-block max-w-[min(calc(100vw-3rem),38rem)] space-y-2">
                    {report.closing && <div className="flex flex-wrap items-center gap-1" role="group" aria-label={`Edit ${label}`}>
                      {editorTabs.filter(([tab]) => tab !== 'drawer' || report.closing).map(([tab, text]) =>
                        <Button key={tab} type="button" size="sm" variant={active === tab ? 'secondary' : 'ghost'} aria-pressed={active === tab} disabled={crewSaving}
                          onClick={() => edit(key, tab)}>{text}</Button>)}
                    </div>}
                    {active === 'crew' && <TipCrewEditor report={report} people={people} timezone={timezone} onSaving={setCrewSaving}
                      onSaved={updated => saveShift(updated, report.split && !updated.split ? 'Crew saved and tip split cleared.' : 'Crew saved.')} />}
                    {active === 'drawer' && report.closing && <Drawer closing={report.closing} />}
                  </div>
                </td>
              </tr>}
            </Fragment>;
          })}
        </tbody>
      </table>
    </div></> : <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
      {needsReview ? (pageCount > 1 ? 'No shifts need review on this page.' : 'No shifts need review for these filters.') :
        staff ? 'No shifts worked match these filters.' : 'No dates match the weekday on this page.'}
    </p>}
    {pageCount > 1 && <nav className="flex flex-wrap items-center gap-2" aria-label="Ledger pages">
      <Button type="button" size="sm" variant="outline" disabled={currentPage === 0 || crewSaving} onClick={() => changePage(currentPage - 1)}>Previous page</Button>
      <span className="text-sm">Page {currentPage + 1} of {pageCount}</span>
      <Button type="button" size="sm" variant="outline" disabled={currentPage + 1 >= pageCount || crewSaving} onClick={() => changePage(currentPage + 1)}>Next page</Button>
    </nav>}
  </section>;
}
