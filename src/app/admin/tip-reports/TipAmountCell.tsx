'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { formatTipMoney, parseTipMoney, type TipAmounts } from '@/lib/closing/tipReportModel';

export const tipAmountFields = [
  ['tipsCents', 'Square tips'],
  ['serviceChargesCents', 'Service charges'],
  ['thirdPartyCents', 'Third-party tips'],
] as const satisfies readonly (readonly [keyof TipAmounts, string])[];

export default function TipAmountCell({ cents, field, label, disabled, onCommit }: {
  cents: number; field: keyof TipAmounts; label: string; disabled: boolean; onCommit: (cents: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const cancel = useRef(false);

  function finish(value: string) {
    if (cancel.current) {
      cancel.current = false;
      setDraft(null);
      setInvalid(false);
      return;
    }
    if (draft === null) return;
    const normalized = value.trim();
    const parsed = parseTipMoney(/^\$?\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(normalized) ? normalized.replace(/,/g, '') : normalized);
    setInvalid(parsed === null);
    if (parsed !== null) {
      setDraft(null);
      onCommit(parsed);
    }
  }

  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel.current = true;
      event.currentTarget.blur();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const input = event.currentTarget;
      const column = Array.from(input.closest('tbody')?.querySelectorAll<HTMLInputElement>(`input[data-tip-amount="${field}"]:enabled`) ?? []);
      const next = column[column.indexOf(input) + (event.shiftKey ? -1 : 1)];
      if (next) next.focus();
      else input.blur();
    }
  }

  return <td className="border-l p-0">
    <input type="text" inputMode="decimal" autoComplete="off" maxLength={14} data-tip-amount={field} aria-label={label}
      disabled={disabled} aria-invalid={invalid} aria-describedby={invalid ? id : undefined}
      className="min-h-10 w-full min-w-24 rounded-none bg-transparent px-2.5 py-1 text-right tabular-nums outline-none enabled:hover:bg-primary/5 focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[invalid=true]:bg-destructive/10 disabled:opacity-65"
      value={draft ?? formatTipMoney(cents)}
      onFocus={event => {
        if (draft === null) setDraft((cents / 100).toFixed(2));
        const input = event.currentTarget;
        window.requestAnimationFrame(() => { if (document.activeElement === input) input.select(); });
      }}
      onChange={event => { setDraft(event.target.value); setInvalid(false); }}
      onBlur={event => finish(event.currentTarget.value)}
      onKeyDown={keys} />
    {invalid && <p id={id} role="alert" className="max-w-24 px-2 pb-1 text-xs text-destructive">Enter an amount.</p>}
  </td>;
}
