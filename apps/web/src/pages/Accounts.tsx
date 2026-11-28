import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { ACCOUNT_TYPES, accountCreateSchema, type AccountType } from '@ledgerline/shared';
import { Card, Field, PendingTag } from '../components/ui';
import { db, type Account } from '../db/local';
import { useEntity } from '../hooks/useEntity';
import { syncManager } from '../sync/manager';

export function Accounts() {
  const { code } = useEntity();
  const accounts = useLiveQuery(() => db.accounts.where('entityCode').equals(code).sortBy('code'), [code], []);
  const [form, setForm] = useState({ code: '', name: '', type: 'EXPENSE' as AccountType, parentCode: '' });
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = accountCreateSchema.safeParse({
      id: crypto.randomUUID(),
      entityCode: code,
      code: form.code,
      name: form.name,
      type: form.type,
      parentCode: form.parentCode || null,
    });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Invalid');
    if (accounts.some((a) => a.code === form.code)) return setError('Code already exists');
    const row: Account = { ...parsed.data, active: true, _pending: 1 };
    await db.transaction('rw', db.accounts, db.outbox, async () => {
      await db.accounts.put(row);
      await syncManager.enqueue('account', 'create', parsed.data, { table: 'accounts', id: row.id });
    });
    setForm({ code: '', name: '', type: form.type, parentCode: '' });
    setError(null);
  };

  return (
    <>
      <Card title="Chart of accounts">
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>Type</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id} style={{ fontWeight: a.postable ? 400 : 700 }}>
                <td style={{ paddingLeft: `${(a.code.length - 1) * 0.6 + 0.5}rem` }}>{a.code}</td>
                <td>{a.name}</td>
                <td>{a.type}</td>
                <td>
                  <PendingTag pending={a._pending} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Add account (controller)">
        <form className="form" onSubmit={submit}>
          <div className="grid">
            <Field label="Code">
              <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} inputMode="numeric" required />
            </Field>
            <Field label="Type">
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as AccountType })}>
                {ACCOUNT_TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="Parent">
              <select value={form.parentCode} onChange={(e) => setForm({ ...form, parentCode: e.target.value })}>
                <option value="">(none)</option>
                {accounts.filter((a) => !a.postable).map((a) => (
                  <option key={a.id} value={a.code}>
                    {a.code} · {a.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Name">
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          {error && <p className="error">{error}</p>}
          <button className="primary">Add account</button>
        </form>
      </Card>
    </>
  );
}
