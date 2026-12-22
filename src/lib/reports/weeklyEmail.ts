import { escapeHtml } from '../formatting/html.ts';
import type { RestaurantIdentity } from '../restaurant/config.ts';
import { TABLEGO_SERVICES, formatDay, formatPeriod, formatPhone, percent, usd, type WeeklyStatement } from './weeklySummary.ts';

const INK = '#16181d', MUTED = '#6b7079', LINE = '#e7e5e0', PAPER = '#f6f4ef', ACCENT = '#0f5c4d', ACCENT_SOFT = '#e8f1ee';
const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`;
const NUM = 'font-variant-numeric:tabular-nums;';

export function weeklyStatementSubject(statement: WeeklyStatement, restaurant: RestaurantIdentity): string {
  return `${restaurant.shortName} weekly reservation statement · ${formatPeriod(statement.weekStart, statement.weekEnd)}`;
}

function kpi(label: string, value: string, note: string) {
  return `<td width="25%" valign="top" style="padding:16px 14px;border-right:1px solid ${LINE};">
    <div style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${MUTED};">${label}</div>
    <div style="font-size:22px;font-weight:700;color:${INK};margin-top:6px;${NUM}">${value}</div>
    <div style="font-size:12px;color:${MUTED};margin-top:2px;">${note}</div></td>`;
}

function totalRow(label: string, value: string, strong = false) {
  const weight = strong ? 'font-weight:700;font-size:15px;' : 'font-size:14px;';
  const border = strong ? `border-top:1px solid ${INK};` : '';
  return `<tr><td style="padding:7px 0;color:${strong ? INK : MUTED};${weight}${border}">${label}</td>
    <td align="right" style="padding:7px 0;color:${INK};${weight}${border}${NUM}">${value}</td></tr>`;
}

function servicesRows() {
  const cell = (service?: { title: string; detail: string }) => service ? `<td width="50%" valign="top" style="padding:10px 22px 4px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td valign="top" style="padding:1px 10px 0 0;"><div style="width:18px;height:18px;border-radius:9px;background:${ACCENT_SOFT};color:${ACCENT};font-size:11px;font-weight:700;line-height:18px;text-align:center;">&#10003;</div></td>
        <td valign="top"><div style="font-size:13px;font-weight:700;color:${INK};">${escapeHtml(service.title)}</div>
          <div style="font-size:12px;color:${MUTED};line-height:1.45;margin-top:2px;">${escapeHtml(service.detail)}</div></td>
      </tr></table></td>` : '<td width="50%"></td>';
  const rows: string[] = [];
  for (let index = 0; index < TABLEGO_SERVICES.length; index += 2) rows.push(`<tr>${cell(TABLEGO_SERVICES[index])}${cell(TABLEGO_SERVICES[index + 1])}</tr>`);
  return rows.join('');
}

export function renderWeeklyStatementEmail(statement: WeeklyStatement, restaurant: RestaurantIdentity): string {
  const { totals, rates } = statement;
  const period = formatPeriod(statement.weekStart, statement.weekEnd);
  const longDate = (date: string) => formatDay(date, { month: 'long', day: 'numeric', year: 'numeric' });
  const busiest = [...statement.days].sort((a, b) => b.guests - a.guests)[0];
  const maxGuests = Math.max(1, ...statement.days.map(day => day.guests));

  const dayBars = statement.days.map(day => {
    const height = Math.max(day.guests ? 6 : 2, Math.round(day.guests / maxGuests * 64));
    return `<td align="center" valign="bottom" style="padding:0 4px;">
      <div style="font-size:11px;color:${INK};font-weight:600;margin-bottom:4px;${NUM}">${day.guests || ''}</div>
      <div style="height:${height}px;background:${day.guests ? ACCENT : LINE};border-radius:3px 3px 0 0;line-height:${height}px;font-size:1px;">&nbsp;</div>
      <div style="font-size:11px;color:${MUTED};margin-top:6px;">${formatDay(day.date, { weekday: 'short' })}</div>
      <div style="font-size:10px;color:${MUTED};">${formatDay(day.date, { month: 'numeric', day: 'numeric' })}</div></td>`;
  }).join('');

  let lastDate = '';
  const rows = statement.lines.map(line => {
    const day = statement.days.find(d => d.date === line.date);
    const cancelNote = day?.cancelled ? ` <span style="font-weight:400;color:#b42318;">· ${day.cancelled} cancellation${day.cancelled === 1 ? '' : 's'}</span>` : '';
    const dayHeader = line.date !== lastDate
      ? `<tr><td colspan="5" style="padding:14px 0 6px;font-size:12px;font-weight:700;color:${INK};border-bottom:1px solid ${LINE};">${escapeHtml(formatDay(line.date, { weekday: 'long', month: 'short', day: 'numeric' }))}${cancelNote}</td></tr>`
      : '';
    lastDate = line.date;
    return `${dayHeader}<tr>
      <td style="padding:9px 8px 9px 0;font-size:13px;color:${MUTED};white-space:nowrap;border-bottom:1px solid ${LINE};${NUM}">${escapeHtml(line.time)}</td>
      <td style="padding:9px 8px 9px 0;font-size:13px;color:${INK};border-bottom:1px solid ${LINE};">${escapeHtml(line.name)}</td>
      <td style="padding:9px 8px 9px 0;font-size:13px;color:${MUTED};white-space:nowrap;border-bottom:1px solid ${LINE};${NUM}">${escapeHtml(formatPhone(line.phone))}</td>
      <td align="center" style="padding:9px 8px;font-size:13px;color:${INK};border-bottom:1px solid ${LINE};${NUM}">${line.guests}</td>
      <td align="right" style="padding:9px 0;font-size:13px;color:${INK};white-space:nowrap;border-bottom:1px solid ${LINE};${NUM}">${usd(line.totalCents)}</td></tr>`;
  }).join('') || `<tr><td colspan="5" style="padding:18px 0;font-size:13px;color:${MUTED};">No reservations were seated this week.</td></tr>`;

  const exclusions = [
    statement.excluded.cancelled ? `${statement.excluded.cancelled} cancelled` : '',
    statement.excluded.noShow ? `${statement.excluded.noShow} no-show` : '',
  ].filter(Boolean).join(' and ');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${escapeHtml(weeklyStatementSubject(statement, restaurant))}</title></head>
<body style="margin:0;padding:0;background:${PAPER};font-family:${FONT};color:${INK};">
<div style="display:none;max-height:0;overflow:hidden;">${totals.reservations} reservations · ${totals.guests} guests · ${usd(totals.totalCents)} estimated guest spend for ${escapeHtml(period)}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};"><tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border:1px solid ${LINE};border-radius:12px;overflow:hidden;">

  <tr><td style="background:${INK};padding:22px 32px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="font-size:20px;font-weight:800;letter-spacing:-.02em;color:#ffffff;">Table<span style="color:#7fd1b9;">Go</span></td>
      <td align="right" style="font-size:12px;color:#b9bcc3;">Weekly statement<br><span style="color:#ffffff;${NUM}">${escapeHtml(statement.statementNumber)}</span></td>
    </tr></table></td></tr>

  <tr><td style="padding:28px 32px 8px;">
    <div style="font-size:13px;color:${MUTED};">${escapeHtml(restaurant.name)} · ${escapeHtml(restaurant.location)}</div>
    <h1 style="margin:6px 0 4px;font-size:24px;line-height:1.25;font-weight:700;color:${INK};">Your week in reservations</h1>
    <div style="font-size:15px;color:${INK};">${escapeHtml(period)}</div>
    <p style="margin:14px 0 0;font-size:14px;line-height:1.6;color:#3d4148;">
      TableGo booked <strong>${totals.reservations} reservations</strong> for <strong>${totals.guests} guests</strong> this week,
      an estimated <strong>${usd(totals.totalCents)}</strong> in guest spend.${busiest && busiest.guests ? ` ${escapeHtml(formatDay(busiest.date, { weekday: 'long' }))} was your busiest day with ${busiest.guests} guests.` : ''}
    </p></td></tr>

  <tr><td style="padding:20px 32px 4px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:10px;border-collapse:separate;">
      <tr>${kpi('Reservations', String(totals.reservations), 'honored this week')}
      ${kpi('Guests', String(totals.guests), `${totals.averagePartySize.toFixed(1)} avg. party`)}
      ${kpi('Est. revenue', usd(totals.totalCents), 'incl. tax &amp; tip')}
      <td width="25%" valign="top" style="padding:16px 14px;background:${ACCENT_SOFT};border-radius:0 10px 10px 0;">
        <div style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${ACCENT};">TableGo fee*</div>
        <div style="font-size:22px;font-weight:700;color:${ACCENT};margin-top:6px;${NUM}">${usd(totals.commissionCents)}</div>
        <div style="font-size:12px;color:${ACCENT};margin-top:2px;">Due ${escapeHtml(formatDay(statement.dueOn, { month: 'short', day: 'numeric' }))}</div></td></tr>
    </table></td></tr>

  <tr><td style="padding:12px 32px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fef3f2;border:1px solid #fecdca;border-radius:10px;border-collapse:separate;">
      <tr><td style="padding:12px 16px;font-size:13px;color:#7a271a;">
        <strong style="font-size:15px;color:#b42318;${NUM}">${statement.excluded.cancelled}</strong> cancellation${statement.excluded.cancelled === 1 ? '' : 's'}
        <span style="color:#b54708;">(${statement.excluded.cancelledGuests} guest${statement.excluded.cancelledGuests === 1 ? '' : 's'})</span>${statement.excluded.noShow ? ` &nbsp;·&nbsp; <strong style="color:#b42318;${NUM}">${statement.excluded.noShow}</strong> no-show${statement.excluded.noShow === 1 ? '' : 's'}` : ''}
      </td><td align="right" style="padding:12px 16px;font-size:12px;color:#b54708;">Not included in totals</td></tr>
    </table></td></tr>

  <tr><td style="padding:24px 32px 0;">
    <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${MUTED};margin-bottom:12px;">Guests by day</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${dayBars}</tr></table></td></tr>

  <tr><td style="padding:28px 32px 0;">
    <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${MUTED};">Reservation detail</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:6px;">
      <tr>
        <th align="left" style="padding:8px 8px 8px 0;font-size:11px;font-weight:600;color:${MUTED};text-transform:uppercase;letter-spacing:.04em;">Time</th>
        <th align="left" style="padding:8px 8px 8px 0;font-size:11px;font-weight:600;color:${MUTED};text-transform:uppercase;letter-spacing:.04em;">Guest</th>
        <th align="left" style="padding:8px 8px 8px 0;font-size:11px;font-weight:600;color:${MUTED};text-transform:uppercase;letter-spacing:.04em;">Phone</th>
        <th align="center" style="padding:8px;font-size:11px;font-weight:600;color:${MUTED};text-transform:uppercase;letter-spacing:.04em;">Party</th>
        <th align="right" style="padding:8px 0;font-size:11px;font-weight:600;color:${MUTED};text-transform:uppercase;letter-spacing:.04em;">Est. revenue</th>
      </tr>${rows}
    </table></td></tr>

  <tr><td style="padding:24px 32px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="38%"></td><td>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${totalRow(`Food &amp; beverage (${totals.guests} guests × ${usd(rates.averageCheckCents)})`, usd(totals.subtotalCents))}
        ${totalRow(`Sales tax (${percent(rates.salesTaxBps)}, ${escapeHtml(rates.taxJurisdiction)})`, usd(totals.taxCents))}
        ${totalRow(`Gratuity (${percent(rates.gratuityBps)})`, usd(totals.gratuityCents))}
        ${totalRow('Estimated guest spend', usd(totals.totalCents), true)}
      </table></td></tr></table></td></tr>

  <tr><td style="padding:28px 32px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${ACCENT_SOFT};border-radius:10px;">
      <tr><td style="padding:20px 22px;">
        <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${ACCENT};font-weight:700;">TableGo service fee*</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;">
          <tr><td style="padding:5px 0;font-size:14px;color:${INK};">Estimated food &amp; beverage sales</td><td align="right" style="padding:5px 0;font-size:14px;${NUM}">${usd(totals.subtotalCents)}</td></tr>
          <tr><td style="padding:5px 0;font-size:14px;color:${INK};">Commission rate</td><td align="right" style="padding:5px 0;font-size:14px;${NUM}">${percent(rates.commissionBps)}</td></tr>
          <tr><td style="padding:5px 0;font-size:13px;color:${MUTED};">Effective cost per seated guest</td><td align="right" style="padding:5px 0;font-size:13px;color:${MUTED};${NUM}">${usd(totals.commissionPerGuestCents)}</td></tr>
          <tr><td style="padding:10px 0 0;font-size:16px;font-weight:700;color:${ACCENT};border-top:1px solid #c7ddd6;">Amount due</td>
              <td align="right" style="padding:10px 0 0;font-size:20px;font-weight:800;color:${ACCENT};border-top:1px solid #c7ddd6;${NUM}">${usd(totals.commissionCents)}</td></tr>
        </table>
        <div style="font-size:12px;color:${ACCENT};margin-top:10px;">Payment due ${escapeHtml(longDate(statement.dueOn))} (net ${rates.paymentTermsDays}). Charged on pre-tax sales only; tax and gratuity are never commissioned.</div>
      </td></tr></table></td></tr>

  <tr><td style="padding:14px 32px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:10px;border-collapse:separate;">
      <tr><td colspan="2" style="padding:18px 22px 4px;">
        <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${INK};font-weight:700;">What your ${percent(rates.commissionBps)} includes</div>
        <div style="font-size:13px;color:${MUTED};margin-top:4px;line-height:1.5;">One platform for your front of house, back of house and marketing.</div>
      </td></tr>
      ${servicesRows()}
      <tr><td colspan="2" style="padding:0 0 10px;font-size:1px;line-height:1px;">&nbsp;</td></tr>
    </table></td></tr>

  <tr><td style="padding:24px 32px 28px;">
    <p style="margin:0;font-size:12px;line-height:1.6;color:${MUTED};">
      Revenue figures are estimates based on an average check of ${usd(rates.averageCheckCents)} per guest, ${percent(rates.salesTaxBps)} sales tax for ${escapeHtml(rates.taxJurisdiction)} and an ${percent(rates.gratuityBps)} gratuity.
      ${exclusions ? `Cancelled and no-show reservations (${exclusions}) are not included.` : 'Cancelled and no-show reservations are not included.'}
      A PDF copy of this statement is attached for your records.
    </p>
    <p style="margin:8px 0 0;font-size:11px;line-height:1.5;color:${MUTED};">*Fees have been waived.</p></td></tr>

  <tr><td style="background:${PAPER};padding:18px 32px;border-top:1px solid ${LINE};font-size:12px;color:${MUTED};line-height:1.6;">
    Statement ${escapeHtml(statement.statementNumber)} · Issued ${escapeHtml(longDate(statement.issuedOn))}<br>
    Billed to ${escapeHtml(restaurant.name)}, ${escapeHtml(restaurant.address)}
  </td></tr>
</table></td></tr></table></body></html>`;
}

export function renderWeeklyStatementText(statement: WeeklyStatement, restaurant: RestaurantIdentity): string {
  const { totals, rates } = statement;
  const lines = statement.lines.map(line =>
    `${formatDay(line.date, { weekday: 'short', month: 'short', day: 'numeric' })}  ${line.time.padEnd(8)}  ${line.name}  ${formatPhone(line.phone)}  party of ${line.guests}  ${usd(line.totalCents)}`);
  return [
    `TableGo weekly statement ${statement.statementNumber}`,
    `${restaurant.name} · ${formatPeriod(statement.weekStart, statement.weekEnd)}`, '',
    `Reservations: ${totals.reservations}`, `Guests: ${totals.guests}`, `Cancellations: ${statement.excluded.cancelled} (not included in totals)`, `Estimated guest spend: ${usd(totals.totalCents)}`, '',
    ...lines, '',
    `Food & beverage (${totals.guests} × ${usd(rates.averageCheckCents)}): ${usd(totals.subtotalCents)}`,
    `Sales tax (${percent(rates.salesTaxBps)}): ${usd(totals.taxCents)}`,
    `Gratuity (${percent(rates.gratuityBps)}): ${usd(totals.gratuityCents)}`,
    `Estimated guest spend: ${usd(totals.totalCents)}`, '',
    `TableGo service fee* (${percent(rates.commissionBps)} of pre-tax sales): ${usd(totals.commissionCents)}`,
    `Payment due ${formatDay(statement.dueOn, { month: 'long', day: 'numeric', year: 'numeric' })}.`,
    '', `What your ${percent(rates.commissionBps)} includes:`, ...TABLEGO_SERVICES.map(service => `- ${service.title}: ${service.detail}`), '',
    '*Fees have been waived.',
  ].join('\n');
}
