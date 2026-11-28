import { useLiveQuery } from 'dexie-react-hooks';
import { Card, Empty, PendingTag } from '../components/ui';
import { db } from '../db/local';
import { useEntity } from '../hooks/useEntity';
import { syncManager } from '../sync/manager';

export function Periods() {
  const { code } = useEntity();
  const data = useLiveQuery(async () => {
    const periods = await db.periods.where('entityCode').equals(code).toArray();
    const fromEntries = (await db.entries.where('entityCode').equals(code).toArray()).map((e) => e.period);
    const all = [...new Set([...periods.map((p) => p.period), ...fromEntries])].sort().reverse();
    return all.map((p) => periods.find((x) => x.period === p) ?? { id: `${code}:${p}`, entityCode: code, period: p, status: 'OPEN' as const });
  }, [code], []);

  const act = async (period: string, op: 'close' | 'reopen') => {
    await db.periods.put({ id: `${code}:${period}`, entityCode: code, period, status: op === 'close' ? 'CLOSED' : 'OPEN', _pending: 1 });
    await syncManager.enqueue('period', op, { entityCode: code, period });
  };

  return (
    <Card title="Fiscal periods">
      {data.length === 0 && <Empty>No periods yet - they open automatically on first posting.</Empty>}
      <ul className="list">
        {data.map((p) => (
          <li key={p.id}>
            <div>
              <strong>{p.period}</strong> <span className={`tag ${p.status === 'OPEN' ? 'tag-ok' : 'tag-warn'}`}>{p.status}</span>{' '}
              <PendingTag pending={'_pending' in p ? p._pending : undefined} />
            </div>
            {p.status === 'OPEN' ? (
              <button onClick={() => void act(p.period, 'close')}>Close</button>
            ) : (
              <button className="danger" onClick={() => void act(p.period, 'reopen')}>
                Reopen
              </button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
