import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { formatMinor, trialBalance } from '@ledgerline/shared';
import { Card, Empty } from '../components/ui';
import { db } from '../db/local';
import { useEntity } from '../hooks/useEntity';

export function TrialBalance() {
  const { code, entity, base } = useEntity();
  const [to, setTo] = useState(new Date().toISOString().slice(0, 7));
  const tb = useLiveQuery(async () => {
    const accounts = await db.accounts.where('entityCode').equals(code).toArray();
    const entries = await db.entries.where('entityCode').equals(code).toArray();
    const startMonth = entity?.fiscalYearStartMonth ?? 1;
    const [y, m] = to.split('-').map(Number) as [number, number];
    const fyStart = `${m >= startMonth ? y : y - 1}-${String(startMonth).padStart(2, '0')}`;
    return trialBalance(accounts, entries, { toPeriod: to, fiscalYearStart: fyStart });
  }, [code, to, entity?.fiscalYearStartMonth]);

  return (
    <Card
      title={`Trial balance · ${code}`}
      actions={
        <div className="row">
          <input type="month" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} />
          <button onClick={() => window.print()}>Print</button>
        </div>
      }
    >
      {!tb?.rows.length && <Empty>No postings up to {to}.</Empty>}
      <table>
        <thead>
          <tr>
            <th>Account</th>
            <th>Name</th>
            <th className="num">Debit</th>
            <th className="num">Credit</th>
            <th className="num">Balance</th>
          </tr>
        </thead>
        <tbody>
          {tb?.rows.map((r) => (
            <tr key={r.code}>
              <td>{r.code}</td>
              <td>{r.name}</td>
              <td className="num">{formatMinor(r.debit, base)}</td>
              <td className="num">{formatMinor(r.credit, base)}</td>
              <td className="num">{formatMinor(r.balance, base)}</td>
            </tr>
          ))}
        </tbody>
        {tb && (
          <tfoot>
            <tr>
              <td colSpan={2}>Totals</td>
              <td className="num">{formatMinor(tb.totalDebit, base)}</td>
              <td className="num">{formatMinor(tb.totalCredit, base)}</td>
              <td className="num">NI {formatMinor(tb.netIncome, base)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </Card>
  );
}
