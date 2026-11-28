import { useLiveQuery } from 'dexie-react-hooks';
import { formatMinor, trialBalance } from '@ledgerline/shared';
import { Card, Stat } from '../components/ui';
import { db } from '../db/local';
import { useEntity } from '../hooks/useEntity';

export function Dashboard() {
  const { code, entity, base } = useEntity();
  const data = useLiveQuery(async () => {
    const [accounts, entries] = await Promise.all([
      db.accounts.where('entityCode').equals(code).toArray(),
      db.entries.where('entityCode').equals(code).toArray(),
    ]);
    const to = new Date().toISOString().slice(0, 7);
    const fyStart = `${to.slice(0, 4)}-${String(entity?.fiscalYearStartMonth ?? 1).padStart(2, '0')}`;
    return { tb: trialBalance(accounts, entries, { toPeriod: to, fiscalYearStart: fyStart }), count: entries.length };
  }, [code, entity?.fiscalYearStartMonth]);

  const sum = (pred: (c: string) => boolean) => data?.tb.rows.filter((r) => pred(r.code)).reduce((a, r) => a + r.balance, 0) ?? 0;
  const fmt = (n: number) => formatMinor(n, base);

  return (
    <>
      <Card title={`${entity?.name ?? code} · ${base}`}>
        <div className="grid">
          <Stat label="Treasury (class 5)" value={fmt(sum((c) => c.startsWith('5')))} />
          <Stat label="Receivables (411)" value={fmt(sum((c) => c.startsWith('411')))} />
          <Stat label="Payables (401)" value={fmt(sum((c) => c.startsWith('401')))} />
          <Stat label="Net income YTD" value={fmt(data?.tb.netIncome ?? 0)} tone={(data?.tb.netIncome ?? 0) >= 0 ? 'ok' : 'danger'} />
        </div>
      </Card>
      <Card title="Ledger health">
        <div className="grid">
          <Stat label="Entries on device" value={data?.count ?? 0} />
          <Stat
            label="Trial balance"
            value={data && data.tb.totalDebit === data.tb.totalCredit ? 'Balanced' : 'Out of balance'}
            tone={data && data.tb.totalDebit === data.tb.totalCredit ? 'ok' : 'danger'}
          />
        </div>
        <p className="muted">Figures are computed on this device from synced and pending entries, so they work offline.</p>
      </Card>
    </>
  );
}
