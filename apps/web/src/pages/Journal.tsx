import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useState } from 'react';
import { formatMinor } from '@ledgerline/shared';
import { Card, Empty, PendingTag } from '../components/ui';
import { db, type JournalEntry } from '../db/local';
import { useEntity } from '../hooks/useEntity';
import { syncManager } from '../sync/manager';

export function Journal() {
  const { code, base } = useEntity();
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [open, setOpen] = useState<string | null>(null);
  const entries = useLiveQuery(
    () => db.entries.where('[entityCode+period]').equals([code, period]).reverse().sortBy('date'),
    [code, period],
    [],
  );

  const reverse = async (e: JournalEntry) => {
    if (!confirm(`Reverse entry #${e.entryNo ?? 'pending'}? A mirror entry will be posted today.`)) return;
    await syncManager.enqueue('journal', 'reverse', { id: crypto.randomUUID(), entryId: e.id, date: new Date().toISOString().slice(0, 10) });
  };

  return (
    <Card title="Journal" actions={<input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} style={{ width: 'auto' }} />}>
      {entries.length === 0 && <Empty>No entries for {period}.</Empty>}
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Date</th>
            <th>Memo</th>
            <th className="num">Amount ({base})</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <Fragment key={e.id}>
              <tr onClick={() => setOpen(open === e.id ? null : e.id)} style={{ cursor: 'pointer' }}>
                <td>{e.entryNo ?? '—'}</td>
                <td>{e.date}</td>
                <td>
                  {e.memo} <PendingTag pending={e._pending} />
                </td>
                <td className="num">{formatMinor(e.totalBase, base)}</td>
                <td>
                  <span className={`tag ${e.status === 'REVERSED' ? 'tag-warn' : 'tag-ok'}`}>{e.reversalOf ? 'REVERSAL' : e.status}</span>
                </td>
                <td>
                  {e.status === 'POSTED' && !e.reversalOf && !e._pending && (
                    <button onClick={(ev) => (ev.stopPropagation(), void reverse(e))}>Reverse</button>
                  )}
                </td>
              </tr>
              {open === e.id &&
                e.lines.map((l) => (
                  <tr key={l.id} className="muted">
                    <td />
                    <td>{l.accountCode}</td>
                    <td>{l.description}</td>
                    <td className="num">
                      {l.debit ? `Dr ${formatMinor(l.debit, l.currency)}` : `Cr ${formatMinor(l.credit, l.currency)}`}
                    </td>
                    <td colSpan={2}>{l.currency !== base && `@ ${l.fxRate}`}</td>
                  </tr>
                ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
