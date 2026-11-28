import { Router } from 'express';
import { z } from 'zod';
import { trialBalance, type LedgerAccount, type LedgerEntry } from '@ledgerline/shared';
import { pool } from '../db/pool';
import { NotFoundError } from '../errors';
import { ah } from '../http/context';

export const domainRouter = Router();

const periodQuery = z.object({
  entity: z.string().min(1),
  to: z.string().regex(/^\d{4}-\d{2}$/),
});

/** Server-side trial balance (authoritative; the client computes the same figures offline). */
domainRouter.get(
  '/reports/trial-balance',
  ah(async (req, res) => {
    const { entity, to } = periodQuery.parse(req.query);
    const [ent] = await pool.query('SELECT fiscal_year_start_month AS m FROM entities WHERE code = ?', [entity]);
    if (!ent) throw new NotFoundError(`Entity ${entity}`);
    const [year, month] = to.split('-').map(Number) as [number, number];
    const fyYear = month >= ent.m ? year : year - 1;
    const fiscalYearStart = `${fyYear}-${String(ent.m).padStart(2, '0')}`;

    const accounts: LedgerAccount[] = await pool.query('SELECT code, name, type FROM accounts WHERE entity_code = ?', [entity]);
    const rows: Array<{ period: string; account_code: string; d: number; c: number }> = await pool.query(
      `SELECT e.period, a.code AS account_code, SUM(l.base_debit) AS d, SUM(l.base_credit) AS c
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
       WHERE e.entity_code = ? AND e.period <= ? GROUP BY e.period, a.code`,
      [entity, to],
    );
    const entries: LedgerEntry[] = rows.map((r) => ({
      period: r.period,
      status: 'POSTED',
      lines: [{ accountCode: r.account_code, baseDebit: Number(r.d), baseCredit: Number(r.c) }],
    }));
    res.json({ entity, to, fiscalYearStart, ...trialBalance(accounts, entries, { toPeriod: to, fiscalYearStart }) });
  }),
);

domainRouter.get(
  '/reports/account-ledger/:code',
  ah(async (req, res) => {
    const { entity } = z.object({ entity: z.string().min(1) }).parse(req.query);
    const lines = await pool.query(
      `SELECT e.entry_no, e.entry_date, e.memo, l.currency, l.debit, l.credit, l.base_debit, l.base_credit,
              CAST(SUM(l.base_debit - l.base_credit) OVER (ORDER BY e.entry_date, e.entry_no, l.line_no) AS SIGNED) AS running_balance
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
       WHERE e.entity_code = ? AND a.code = ?
       ORDER BY e.entry_date, e.entry_no, l.line_no`,
      [entity, req.params.code],
    );
    res.json({ entity, account: req.params.code, lines });
  }),
);

domainRouter.get(
  '/fx-rates',
  ah(async (_req, res) => {
    res.json(await pool.query('SELECT * FROM fx_rates ORDER BY rate_date DESC LIMIT 200'));
  }),
);
