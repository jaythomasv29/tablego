'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { CalendarRange, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { tipStaffKey } from '@/lib/closing/tipReportModel';
import { scheduleDays, scheduleName, scheduleShiftLimit, scheduleShifts, type ScheduleDay, type WeeklySchedule } from '@/lib/schedule/model';
import { formatDateForDisplay } from '@/utils/dateUtils';

type ScheduleData = { schedule: WeeklySchedule; suggestedStaff: string[] };
const shiftNames = { lunch: 'Lunch', dinner: 'Dinner' };
const endpoint = '/api/staff/schedule';

export default function SchedulePage() {
  const addId = useId();
  const [data, setData] = useState<ScheduleData | null>(null);
  const [draft, setDraft] = useState<WeeklySchedule | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const changed = data !== null && draft !== null && JSON.stringify(data.schedule) !== JSON.stringify(draft);

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not load the weekly schedule.');
        if (controller.signal.aborted) return;
        setData(result);
        setDraft(result.schedule);
      })
      .catch(problem => {
        if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : 'Could not load the weekly schedule.');
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  function edit(next: WeeklySchedule) {
    setError('');
    setNotice('');
    setDraft(next);
  }

  function toggle(day: ScheduleDay, shift: typeof scheduleShifts[number], member: string) {
    if (!draft || saving) return;
    const crew = draft.week[day][shift];
    if (!crew) return;
    const assigned = crew.includes(member);
    if (!assigned && crew.length >= scheduleShiftLimit) {
      setError(`A shift can have up to ${scheduleShiftLimit} staff.`);
      return;
    }
    edit({ ...draft, week: { ...draft.week, [day]: {
      ...draft.week[day], [shift]: assigned ? crew.filter(name => name !== member) : [...crew, member],
    } } });
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    const member = scheduleName(name);
    if (!member || draft.staff.some(existing => tipStaffKey(existing) === tipStaffKey(member))) {
      setError('Enter a staff name that is new to this schedule.');
      return;
    }
    if (draft.staff.length >= 100) {
      setError('This schedule can have up to 100 staff members.');
      return;
    }
    edit({ ...draft, staff: [...draft.staff, member] });
    setName('');
  }

  function remove(member: string) {
    if (!draft || saving) return;
    const week = { ...draft.week };
    for (const [day] of scheduleDays) {
      const { lunch, dinner } = week[day];
      week[day] = {
        lunch: lunch?.filter(name => name !== member) ?? null,
        dinner: dinner?.filter(name => name !== member) ?? null,
      };
    }
    edit({ ...draft, staff: draft.staff.filter(name => name !== member), week });
  }

  async function save() {
    if (!draft || !changed || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(endpoint, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the weekly schedule.');
      setData(current => current && { ...current, schedule: result.schedule });
      setDraft(result.schedule);
      setNotice('Schedule saved.');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save the weekly schedule.');
    } finally {
      setSaving(false);
    }
  }

  function loadLatest() {
    setData(null);
    setDraft(null);
    setError('');
    setNotice('');
    setReload(value => value + 1);
  }

  const staff = draft ? [...draft.staff].sort((a, b) => a.localeCompare(b)) : [];
  const roster = new Set(staff.map(tipStaffKey));
  const suggestions = Array.from(new Set(data?.suggestedStaff ?? [])).filter(name => !roster.has(tipStaffKey(name))).sort();

  return (
    <main className="mx-auto min-w-0 max-w-screen-2xl space-y-4 p-3 sm:p-5">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <CalendarRange aria-hidden="true" className="size-6 shrink-0 text-primary" />Schedule
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">Select Lunch or Dinner to assign a recurring shift. Telegram’s /crew shows the saved plan.</p>
      </header>

      {data && draft ? <>
        <section aria-label="Schedule controls" className="flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-card p-3">
          <form onSubmit={add} className="flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-xs font-medium">
              <span>Staff name</span>
              <input list={addId} value={name} onChange={event => setName(event.target.value)} disabled={saving}
                className="block min-h-10 max-w-full rounded-md border bg-background px-2 text-sm" />
            </label>
            <datalist id={addId}>{suggestions.map(member => <option key={member} value={member} />)}</datalist>
            <Button type="submit" variant="outline" size="sm" disabled={!name.trim() || saving}>Add staff</Button>
          </form>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={saving || (changed && !error)} onClick={loadLatest}>
              {changed ? 'Discard edits and reload' : 'Refresh'}
            </Button>
            {changed && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => edit(data.schedule)}>Discard edits</Button>}
            <Button type="button" size="sm" disabled={!changed || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save schedule'}</Button>
          </div>
          <p className="w-full text-xs text-muted-foreground" aria-live="polite">
            {notice || (changed ? 'Unsaved changes' : data.schedule.version === 0 ?
              `Starting schedule from ${formatDateForDisplay(data.schedule.updatedAt)}` : `Last saved ${formatDateForDisplay(data.schedule.updatedAt)}`)}
          </p>
        </section>

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="max-h-[70vh] overflow-auto rounded-lg border bg-card" role="region" aria-label="Weekly staff schedule" tabIndex={0}>
          <table className="w-full min-w-[67rem] border-separate border-spacing-0 text-sm">
            <caption className="sr-only">Recurring lunch and dinner assignments. Press a shift to toggle its assignment.</caption>
            <thead className="sticky top-0 z-20 bg-muted text-muted-foreground">
              <tr className="[&>th]:border-b [&>th]:px-3 [&>th]:py-2">
                <th scope="col" className="sticky left-0 z-10 bg-muted text-left font-medium">FOH staff</th>
                {scheduleDays.map(([day, label]) => <th key={day} scope="col" className="border-l text-center font-medium">{label}</th>)}
                <th scope="col" className="border-l text-right font-medium">Shifts</th>
              </tr>
            </thead>
            <tbody>
              {staff.map(member => {
                const count = scheduleDays.reduce((total, [day]) => total +
                  scheduleShifts.filter(shift => draft.week[day][shift]?.includes(member)).length, 0);
                return <tr key={member} className="[&>td]:border-b [&>th]:border-b">
                  <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-card px-3 py-1 text-left font-semibold">
                    <div className="flex items-center justify-between gap-2">
                      <span>{member}</span>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${member} and their shifts`}
                        title={`Remove ${member} and their shifts`} disabled={saving} onClick={() => remove(member)}>
                        <X aria-hidden="true" className="size-4" />
                      </Button>
                    </div>
                  </th>
                  {scheduleDays.map(([day, label]) =>
                    <td key={day} className="whitespace-nowrap border-l px-1 py-1 text-center">
                      <div className="flex justify-center gap-1">
                        {scheduleShifts.map(shift => {
                          const crew = draft.week[day][shift];
                          const assigned = crew?.includes(member) ?? false;
                          return crew ? <Button key={shift} type="button" size="sm" variant={assigned ? 'secondary' : 'ghost'}
                            aria-label={`${member}, ${label} ${shiftNames[shift]}`} aria-pressed={assigned}
                            className={assigned ? 'text-foreground ring-1 ring-inset ring-ring/50' : 'text-muted-foreground'}
                            disabled={saving} onClick={() => toggle(day, shift, member)}>{shiftNames[shift]}</Button> :
                            <span key={shift} className="self-center px-2 text-xs text-muted-foreground">Closed</span>;
                        })}
                      </div>
                    </td>
                  )}
                  <td className="border-l px-3 py-2 text-right font-semibold tabular-nums">{count}</td>
                </tr>;
              })}
            </tbody>
            <tfoot>
              <tr className="bg-muted/65 text-xs">
                <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-muted px-3 py-3 text-left font-semibold">Shift coverage</th>
                {scheduleDays.map(([day]) => <td key={day} className="whitespace-nowrap border-l px-2 py-3 text-center tabular-nums">
                  {scheduleShifts.map(shift => {
                    const crew = draft.week[day][shift];
                    return <span key={shift} className={`mx-1 ${crew?.length === 0 ? 'text-destructive' : 'text-muted-foreground'}`}>
                      {shiftNames[shift]} {crew?.length ?? '—'}
                    </span>;
                  })}
                </td>)}
                <td className="border-l" />
              </tr>
            </tfoot>
          </table>
          {staff.length === 0 && <p className="p-3 text-sm text-muted-foreground">Add a staff member to start scheduling.</p>}
        </div>
      </> : error ? <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-sm text-destructive">{error}</p>
        <Button type="button" variant="outline" size="sm" onClick={loadLatest}>Try again</Button>
      </div> : <p role="status" className="text-sm text-muted-foreground">Loading schedule…</p>}
    </main>
  );
}
