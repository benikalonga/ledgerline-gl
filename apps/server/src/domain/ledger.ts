import {
  accountCreateSchema,
  checkJournal,
  journalPostSchema,
  journalReverseSchema,
  periodActionSchema,
  periodOf,
  type CurrencyCode,
} from '@ledgerline/shared';
import type { Conn } from '../db/pool';
import { ConflictError, DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';

interface EntityRow {
  code: string;
  base_currency: CurrencyCode;
}

async function lockEntity(conn: Conn, code: string): Promise<EntityRow> {
  const [row] = await conn.query('SELECT code, base_currency FROM entities WHERE code = ? FOR UPDATE', [code]);
  if (!row) throw new NotFoundError(`Entity ${code}`);
  return row;
}

function requireRole(ctx: RequestContext, role: string): void {
  if (!ctx.roles.includes(role)) throw new DomainError(`Requires role ${role}`, 'FORBIDDEN');
}

async function ensureOpenPeriod(conn: Conn, entityCode: string, period: string): Promise<void> {
  await conn.query('INSERT IGNORE INTO fiscal_periods (entity_code, period) VALUES (?, ?)', [entityCode, period]);
  const [p] = await conn.query('SELECT status FROM fiscal_periods WHERE entity_code = ? AND period = ? FOR UPDATE', [entityCode, period]);
  if (p.status !== 'OPEN') throw new DomainError(`Period ${period} is closed for ${entityCode}`, 'PERIOD_CLOSED');
}

async function latestRate(conn: Conn, from: string, to: string, date: string): Promise<string | undefined> {
  const [r] = await conn.query(
    'SELECT rate FROM fx_rates WHERE from_currency = ? AND to_currency = ? AND rate_date <= ? ORDER BY rate_date DESC LIMIT 1',
    [from, to, date],
  );
  return r ? String(r.rate).replace(/\.?0+$/, '') : undefined;
}

export async function entrySnapshot(conn: Conn, id: string): Promise<Change> {
  const [e] = await conn.query('SELECT * FROM journal_entries WHERE id = ?', [id]);
  const lines = await conn.query(
    `SELECT l.*, a.code AS account_code FROM journal_lines l JOIN accounts a ON a.id = l.account_id
     WHERE l.entry_id = ? ORDER BY l.line_no`,
    [id],
  );
  return {
    entity: 'journalEntry',
    id,
    scope: e.entity_code,
    data: {
      id,
      entityCode: e.entity_code,
      entryNo: e.entry_no,
      date: e.entry_date,
      period: e.period,
      memo: e.memo,
      reference: e.reference,
      status: e.status,
      reversalOf: e.reversal_of,
      reversedBy: e.reversed_by,
      totalBase: e.total_base,
      createdBy: e.created_by,
      postedAt: e.posted_at,
      lines: lines.map((l: Record<string, unknown>) => ({
        id: l.id,
        accountCode: l.account_code,
        description: l.description,
        currency: l.currency,
        debit: l.debit,
        credit: l.credit,
        fxRate: String(l.fx_rate),
        baseDebit: l.base_debit,
        baseCredit: l.base_credit,
      })),
    },
  };
}

async function nextEntryNo(conn: Conn, entityCode: string): Promise<number> {
  const [r] = await conn.query('SELECT COALESCE(MAX(entry_no), 0) + 1 AS n FROM journal_entries WHERE entity_code = ?', [entityCode]);
  return Number(r.n);
}

const accountCreate = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  requireRole(ctx, 'CONTROLLER');
  const a = accountCreateSchema.parse(data);
  await lockEntity(conn, a.entityCode);
  const [dup] = await conn.query('SELECT id FROM accounts WHERE entity_code = ? AND code = ?', [a.entityCode, a.code]);
  if (dup) throw new ConflictError(`Account ${a.code} already exists`, { id: dup.id });
  if (a.parentCode) {
    const [parent] = await conn.query('SELECT postable FROM accounts WHERE entity_code = ? AND code = ?', [a.entityCode, a.parentCode]);
    invariant(parent, `Parent account ${a.parentCode} does not exist`);
  }
  await conn.query(
    'INSERT INTO accounts (id, entity_code, code, name, type, parent_code, postable) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [a.id, a.entityCode, a.code, a.name, a.type, a.parentCode, a.postable ? 1 : 0],
  );
  return [{ entity: 'account', id: a.id, scope: a.entityCode, data: { ...a, active: true } }];
};

const journalPost = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  const input = journalPostSchema.parse(data);
  const entity = await lockEntity(conn, input.entityCode);
  const period = periodOf(input.date);
  await ensureOpenPeriod(conn, entity.code, period);

  const [exists] = await conn.query('SELECT id FROM journal_entries WHERE id = ?', [input.id]);
  if (exists) throw new ConflictError('Journal entry id already used');

  const codes = [...new Set(input.lines.map((l) => l.accountCode))];
  const accounts: Array<{ id: string; code: string; postable: number; active: number }> = await conn.query(
    'SELECT id, code, postable, active FROM accounts WHERE entity_code = ? AND code IN (?)',
    [entity.code, codes],
  );
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  for (const code of codes) {
    const acc = byCode.get(code);
    invariant(acc, `Unknown account ${code}`);
    invariant(acc.postable && acc.active, `Account ${code} does not accept postings`);
  }

  const rates = new Map<string, string | undefined>();
  for (const cur of new Set(input.lines.map((l) => l.currency))) {
    if (cur !== entity.base_currency) rates.set(cur, await latestRate(conn, cur, entity.base_currency, input.date));
  }
  const check = checkJournal(input.lines, entity.base_currency, (c) => rates.get(c));
  if (!check.ok) throw new DomainError(check.errors.join('; '), 'UNBALANCED');

  await conn.query(
    `INSERT INTO journal_entries (id, entity_code, entry_no, entry_date, period, memo, reference, total_base, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [input.id, entity.code, await nextEntryNo(conn, entity.code), input.date, period, input.memo, input.reference ?? null, check.totalDebit, ctx.actorId],
  );
  let lineNo = 0;
  for (const l of check.lines) {
    await conn.query(
      `INSERT INTO journal_lines (id, entry_id, line_no, account_id, description, currency, debit, credit, fx_rate, base_debit, base_credit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [l.id, input.id, ++lineNo, byCode.get(l.accountCode)!.id, l.description ?? null, l.currency, l.debit, l.credit, l.fxRate, l.baseDebit, l.baseCredit],
    );
  }
  return [await entrySnapshot(conn, input.id)];
};

const journalReverse = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  const input = journalReverseSchema.parse(data);
  const [orig] = await conn.query('SELECT * FROM journal_entries WHERE id = ? FOR UPDATE', [input.entryId]);
  if (!orig) throw new NotFoundError('Journal entry');
  if (orig.status === 'REVERSED') throw new ConflictError('Entry already reversed', { reversedBy: orig.reversed_by });
  invariant(!orig.reversal_of, 'A reversal entry cannot itself be reversed');
  await lockEntity(conn, orig.entity_code);
  const period = periodOf(input.date);
  await ensureOpenPeriod(conn, orig.entity_code, period);

  await conn.query(
    `INSERT INTO journal_entries (id, entity_code, entry_no, entry_date, period, memo, reference, reversal_of, total_base, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [input.id, orig.entity_code, await nextEntryNo(conn, orig.entity_code), input.date, period, input.memo ?? `Reversal of #${orig.entry_no}`, orig.reference, orig.id, orig.total_base, ctx.actorId],
  );
  // Mirror every line: debits become credits and vice versa, at the original rate.
  await conn.query(
    `INSERT INTO journal_lines (id, entry_id, line_no, account_id, description, currency, debit, credit, fx_rate, base_debit, base_credit)
     SELECT UUID(), ?, line_no, account_id, description, currency, credit, debit, fx_rate, base_credit, base_debit
     FROM journal_lines WHERE entry_id = ?`,
    [input.id, orig.id],
  );
  await conn.query("UPDATE journal_entries SET status = 'REVERSED', reversed_by = ? WHERE id = ?", [input.id, orig.id]);
  return [await entrySnapshot(conn, orig.id), await entrySnapshot(conn, input.id)];
};

const periodSnapshot = async (conn: Conn, entityCode: string, period: string): Promise<Change> => {
  const [p] = await conn.query('SELECT * FROM fiscal_periods WHERE entity_code = ? AND period = ?', [entityCode, period]);
  return {
    entity: 'period',
    id: `${entityCode}:${period}`,
    scope: entityCode,
    data: { id: `${entityCode}:${period}`, entityCode, period, status: p.status, closedBy: p.closed_by, closedAt: p.closed_at },
  };
};

const periodClose = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  requireRole(ctx, 'CONTROLLER');
  const { entityCode, period } = periodActionSchema.parse(data);
  await lockEntity(conn, entityCode);
  const [earlierOpen] = await conn.query(
    "SELECT period FROM fiscal_periods WHERE entity_code = ? AND period < ? AND status = 'OPEN' LIMIT 1",
    [entityCode, period],
  );
  invariant(!earlierOpen, `Close ${earlierOpen?.period} first: periods close in order`);
  await conn.query(
    `INSERT INTO fiscal_periods (entity_code, period, status, closed_by, closed_at) VALUES (?, ?, 'CLOSED', ?, NOW(3))
     ON DUPLICATE KEY UPDATE status = 'CLOSED', closed_by = VALUES(closed_by), closed_at = VALUES(closed_at)`,
    [entityCode, period, ctx.actorId],
  );
  return [await periodSnapshot(conn, entityCode, period)];
};

const periodReopen = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  requireRole(ctx, 'CONTROLLER');
  const { entityCode, period } = periodActionSchema.parse(data);
  const [later] = await conn.query(
    "SELECT period FROM fiscal_periods WHERE entity_code = ? AND period > ? AND status = 'CLOSED' LIMIT 1",
    [entityCode, period],
  );
  invariant(!later, `Reopen ${later?.period} first: later periods are still closed`);
  await conn.query("UPDATE fiscal_periods SET status = 'OPEN', closed_by = NULL, closed_at = NULL WHERE entity_code = ? AND period = ?", [entityCode, period]);
  return [await periodSnapshot(conn, entityCode, period)];
};

export const ledgerCommands: CommandRegistry = {
  'account.create': accountCreate,
  'journal.post': journalPost,
  'journal.reverse': journalReverse,
  'period.close': periodClose,
  'period.reopen': periodReopen,
};
