import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CURRENCY_CODES,
  checkJournal,
  formatMinor,
  journalPostSchema,
  periodOf,
  toMinor,
  type CurrencyCode,
  type JournalLineInput,
} from '@ledgerline/shared';
import { Card, Field } from '../components/ui';
import { db, rateFor, type JournalEntry } from '../db/local';
import { useEntity } from '../hooks/useEntity';
import { getSession } from '../sync/session';
import { syncManager } from '../sync/manager';

interface DraftLine {
  id: string;
  accountCode: string;
  side: 'D' | 'C';
  amount: string;
  currency: CurrencyCode;
  description: string;
}

const blank = (currency: CurrencyCode, side: 'D' | 'C'): DraftLine => ({ id: crypto.randomUUID(), accountCode: '', side, amount: '', currency, description: '' });

export function NewEntry() {
  const nav = useNavigate();
  const { code, base } = useEntity();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [memo, setMemo] = useState('');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([blank(base, 'D'), blank(base, 'C')]);
  const [rates, setRates] = useState<Partial<Record<CurrencyCode, string>>>({});
  const [error, setError] = useState<string | null>(null);

  const accounts = useLiveQuery(
    () => db.accounts.where('entityCode').equals(code).filter((a) => a.postable && a.active).sortBy('code'),
    [code],
    [],
  );
  const periodClosed = useLiveQuery(async () => (await db.periods.get(`${code}:${periodOf(date)}`))?.status === 'CLOSED', [code, date]);

  useEffect(() => {
    void (async () => {
      const next: Partial<Record<CurrencyCode, string>> = {};
      for (const c of new Set(lines.map((l) => l.currency))) if (c !== base) next[c] = await rateFor(c, base, date);
      setRates(next);
    })();
  }, [lines, base, date]);

  const parsed: JournalLineInput[] = [];
  for (const l of lines) {
    try {
      const minor = l.amount ? toMinor(l.amount, l.currency) : 0;
      parsed.push({ id: l.id, accountCode: l.accountCode, debit: l.side === 'D' ? minor : 0, credit: l.side === 'C' ? minor : 0, currency: l.currency, description: l.description || undefined });
    } catch {
      /* incomplete input */
    }
  }
  const check = checkJournal(parsed, base, (c) => rates[c]);

  const update = (i: number, patch: Partial<DraftLine>) => setLines(lines.map((l, j) => (i === j ? { ...l, ...patch } : l)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const input = journalPostSchema.safeParse({ id: crypto.randomUUID(), entityCode: code, date, memo, reference: reference || undefined, lines: parsed });
    if (!input.success) return setError(input.error.issues.map((i) => i.message).join('; '));
    if (!check.ok) return setError(check.errors.join('; '));
    if (periodClosed) return setError(`Period ${periodOf(date)} is closed.`);

    const optimistic: JournalEntry = {
      id: input.data.id,
      entityCode: code,
      entryNo: null,
      date,
      period: periodOf(date),
      memo,
      reference: reference || null,
      status: 'POSTED',
      totalBase: check.totalDebit,
      createdBy: getSession().actorId,
      lines: check.lines.map((l) => ({ ...l, description: l.description ?? null })),
      _pending: 1,
    };
    await db.transaction('rw', db.entries, db.outbox, async () => {
      await db.entries.put(optimistic);
      await syncManager.enqueue('journal', 'post', input.data, { table: 'entries', id: optimistic.id });
    });
    nav('/journal');
  };

  return (
    <Card title="New journal entry">
      <form className="form" onSubmit={submit}>
        <div className="grid">
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="Reference">
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="DOC_REF" />
          </Field>
        </div>
        <Field label="Memo">
          <input value={memo} onChange={(e) => setMemo(e.target.value)} required maxLength={250} />
        </Field>

        <table>
          <thead>
            <tr>
              <th>Account</th>
              <th>Dr/Cr</th>
              <th className="num">Amount</th>
              <th>Cur.</th>
              <th className="num">{base}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const priced = check.lines.find((p) => p.id === l.id);
              return (
                <tr key={l.id}>
                  <td>
                    <select value={l.accountCode} onChange={(e) => update(i, { accountCode: e.target.value })} required>
                      <option value="">—</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.code}>
                          {a.code} · {a.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select value={l.side} onChange={(e) => update(i, { side: e.target.value as 'D' | 'C' })}>
                      <option value="D">Dr</option>
                      <option value="C">Cr</option>
                    </select>
                  </td>
                  <td>
                    <input inputMode="decimal" value={l.amount} onChange={(e) => update(i, { amount: e.target.value })} placeholder="0.00" required />
                  </td>
                  <td>
                    <select value={l.currency} onChange={(e) => update(i, { currency: e.target.value as CurrencyCode })}>
                      {CURRENCY_CODES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </td>
                  <td className="num">{priced ? formatMinor(priced.baseDebit || priced.baseCredit, base) : '—'}</td>
                  <td>
                    {lines.length > 2 && (
                      <button type="button" className="danger" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>Debits / Credits</td>
              <td className="num" colSpan={2}>
                {formatMinor(check.totalDebit, base)} / {formatMinor(check.totalCredit, base)}
              </td>
            </tr>
          </tfoot>
        </table>

        <div className="row">
          <button type="button" onClick={() => setLines([...lines, blank(base, 'D')])}>
            + Line
          </button>
          <span className={`tag ${check.ok ? 'tag-ok' : 'tag-danger'}`}>{check.ok ? 'Balanced' : 'Not balanced'}</span>
          {check.roundingAdjusted > 0 && <span className="tag tag-warn">FX rounding {check.roundingAdjusted}</span>}
          {periodClosed && <span className="tag tag-danger">Period closed</span>}
        </div>
        {error && <p className="error">{error}</p>}
        <button type="submit" className="primary" disabled={!check.ok || !!periodClosed}>
          Post entry
        </button>
      </form>
    </Card>
  );
}
