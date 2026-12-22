// Weekly reservation statement: estimated guest spend per booking and the TableGo
// service fee. All money is integer cents; rates are basis points (1 bp = 0.01%).

export const STATEMENT_RATES = {
  averageCheckCents: 3200, // $32.00 food & beverage per guest
  salesTaxBps: 975, // Palo Alto, CA 94301 combined rate (CDTFA, effective Apr 1, 2026)
  gratuityBps: 1800, // 18% on the pre-tax check
  commissionBps: 500, // TableGo: 5% of estimated pre-tax food & beverage sales
  taxJurisdiction: 'Palo Alto, CA 94301',
  paymentTermsDays: 14,
};
export type StatementRates = typeof STATEMENT_RATES;

export interface StatementBooking {
  id: string; date: string; time: string; name: string; phone: string; guests: number; status: string;
}
export interface StatementLine extends StatementBooking {
  subtotalCents: number; taxCents: number; gratuityCents: number; totalCents: number;
}
export interface StatementDay { date: string; reservations: number; guests: number; totalCents: number; cancelled: number }
export interface WeeklyStatement {
  statementNumber: string; weekStart: string; weekEnd: string; issuedOn: string; dueOn: string;
  rates: StatementRates; lines: StatementLine[]; days: StatementDay[];
  excluded: { cancelled: number; cancelledGuests: number; noShow: number };
  totals: {
    reservations: number; guests: number; averagePartySize: number;
    subtotalCents: number; taxCents: number; gratuityCents: number; totalCents: number;
    commissionCents: number; commissionPerGuestCents: number;
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const share = (cents: number, bps: number) => Math.round(cents * bps / 10000);

export function addDays(date: string, days: number): string {
  if (!DATE.test(date)) throw new Error(`Invalid calendar date: ${date}`);
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
}
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday

/** The Monday–Sunday week that ends on the most recent Sunday on or before `today`. */
export function statementWeek(today: string): { weekStart: string; weekEnd: string } {
  const weekEnd = addDays(today, -weekday(today));
  return { weekStart: addDays(weekEnd, -6), weekEnd };
}
/** The Monday–Sunday week containing `date` (used for manual sends such as ?week=2026-12-14). */
export function weekContaining(date: string): { weekStart: string; weekEnd: string } {
  const weekStart = addDays(date, -((weekday(date) + 6) % 7));
  return { weekStart, weekEnd: addDays(weekStart, 6) };
}

function minutesOf(time: string): number {
  const match = time.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return 24 * 60;
  return (Number(match[1]) % 12 + (match[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(match[2]);
}

export function lineEstimate(guests: number, rates: StatementRates = STATEMENT_RATES) {
  const subtotalCents = guests * rates.averageCheckCents;
  const taxCents = share(subtotalCents, rates.salesTaxBps), gratuityCents = share(subtotalCents, rates.gratuityBps);
  return { subtotalCents, taxCents, gratuityCents, totalCents: subtotalCents + taxCents + gratuityCents };
}

export function buildWeeklyStatement(bookings: StatementBooking[], week: { weekStart: string; weekEnd: string },
  options: { accountCode?: string; rates?: StatementRates } = {}): WeeklyStatement {
  const rates = options.rates || STATEMENT_RATES;
  const inWeek = bookings.filter(booking => booking.date >= week.weekStart && booking.date <= week.weekEnd);
  const cancelled = inWeek.filter(booking => booking.status === 'cancelled').length;
  const cancelledGuests = inWeek.filter(booking => booking.status === 'cancelled').reduce((t, b) => t + b.guests, 0);
  const noShow = inWeek.filter(booking => booking.status === 'no-show').length;
  const lines = inWeek
    .filter(booking => booking.status !== 'cancelled' && booking.status !== 'no-show' && booking.guests > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || minutesOf(a.time) - minutesOf(b.time) || a.name.localeCompare(b.name))
    .map(booking => ({ ...booking, ...lineEstimate(booking.guests, rates) }));
  const sum = (key: 'guests' | 'subtotalCents' | 'taxCents' | 'gratuityCents' | 'totalCents') =>
    lines.reduce((total, line) => total + line[key], 0);
  const days: StatementDay[] = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(week.weekStart, index), dayLines = lines.filter(line => line.date === date);
    return { date, reservations: dayLines.length, guests: dayLines.reduce((t, l) => t + l.guests, 0), totalCents: dayLines.reduce((t, l) => t + l.totalCents, 0),
      cancelled: inWeek.filter(booking => booking.date === date && booking.status === 'cancelled').length };
  });
  const guests = sum('guests'), subtotalCents = sum('subtotalCents');
  const commissionCents = share(subtotalCents, rates.commissionBps);
  const issuedOn = week.weekEnd;
  return {
    statementNumber: `TG-${options.accountCode || 'THAI'}-${week.weekEnd.replaceAll('-', '')}`,
    weekStart: week.weekStart, weekEnd: week.weekEnd, issuedOn, dueOn: addDays(issuedOn, rates.paymentTermsDays),
    rates, lines, days, excluded: { cancelled, cancelledGuests, noShow },
    totals: {
      reservations: lines.length, guests, averagePartySize: lines.length ? Math.round(guests / lines.length * 10) / 10 : 0,
      subtotalCents, taxCents: sum('taxCents'), gratuityCents: sum('gratuityCents'), totalCents: sum('totalCents'),
      commissionCents, commissionPerGuestCents: guests ? Math.round(commissionCents / guests) : 0,
    },
  };
}

// ---- Shared formatting -------------------------------------------------------
export const usd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
export const percent = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0).replace(/(\.\d)0$/, '$1')}%`;
const utcNoon = (date: string) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, 12)); };
export const formatDay = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(utcNoon(date));
export function formatPeriod(start: string, end: string): string {
  const sameMonth = start.slice(0, 7) === end.slice(0, 7), sameYear = start.slice(0, 4) === end.slice(0, 4);
  const from = formatDay(start, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  const to = sameMonth ? `${Number(end.slice(8))}, ${end.slice(0, 4)}` : formatDay(end, { month: 'short', day: 'numeric', year: 'numeric' });
  return `${from} – ${to}`;
}
export function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : phone || '—';
}

/** What the TableGo commission covers, shown beside the fee on every statement. */
export const TABLEGO_SERVICES: { title: string; detail: string }[] = [
  { title: 'Online reservations', detail: 'Booking site, live availability, SMS & email confirmations' },
  { title: 'Guest relationships', detail: 'Guest profiles, visit history, feedback and no-show tracking' },
  { title: 'Catering', detail: 'Online catering orders from your print menu, inbox and proposals' },
  { title: 'Facebook page management', detail: 'Page posts, updates and guest messages handled for you' },
  { title: 'Email marketing', detail: 'Campaigns, mailing list, website banner and guest insights' },
  { title: 'Service console', detail: 'Today board, live reservation alerts and Telegram staff updates' },
  { title: 'Team & tips', detail: 'Weekly staff schedules, shift reminders, tip reports and splits' },
  { title: 'Back of house', detail: 'Inventory, food labels, menu, hours and holiday closures' },
];
