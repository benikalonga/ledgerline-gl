import { z } from 'zod';
import { CURRENCIES, CURRENCY_CODES, type CurrencyCode } from './money';
import { codeSchema, idSchema, isoDateSchema } from './sync';

export const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Debit-normal accounts grow with debits; credit-normal accounts grow with credits. */
export function normalSide(type: AccountType): 'DEBIT' | 'CREDIT' {
  return type === 'ASSET' || type === 'EXPENSE' ? 'DEBIT' : 'CREDIT';
}

const currency = z.enum(CURRENCY_CODES as [CurrencyCode, ...CurrencyCode[]]);
const minor = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const fxRateSchema = z.string().regex(/^\d{1,10}(\.\d{1,8})?$/, 'FX rate: up to 8 decimals');

export const accountCreateSchema = z.object({
  id: idSchema,
  entityCode: codeSchema,
  code: z.string().regex(/^\d{2,10}$/, 'Account codes are numeric (SYSCOHADA style)'),
  name: z.string().min(1).max(120),
  type: z.enum(ACCOUNT_TYPES),
  parentCode: z.string().regex(/^\d{1,10}$/).nullable().default(null),
  postable: z.boolean().default(true),
});
export type AccountCreate = z.infer<typeof accountCreateSchema>;

export const journalLineSchema = z
  .object({
    id: idSchema,
    accountCode: z.string().regex(/^\d{2,10}$/),
    debit: minor.default(0),
    credit: minor.default(0),
    currency,
    fxRate: fxRateSchema.optional(),
    description: z.string().max(200).optional(),
  })
  .refine((l) => (l.debit > 0) !== (l.credit > 0), 'Each line must have either a debit or a credit');
export type JournalLineInput = z.infer<typeof journalLineSchema>;

export const journalPostSchema = z.object({
  id: idSchema,
  entityCode: codeSchema,
  date: isoDateSchema,
  memo: z.string().min(1).max(250),
  reference: z.string().max(64).optional(),
  lines: z.array(journalLineSchema).min(2).max(500),
});
export type JournalPost = z.infer<typeof journalPostSchema>;

export const journalReverseSchema = z.object({
  id: idSchema,
  entryId: idSchema,
  date: isoDateSchema,
  memo: z.string().max(250).optional(),
});

export const periodActionSchema = z.object({
  entityCode: codeSchema,
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});

export function periodOf(date: string): string {
  return date.slice(0, 7);
}

/**
 * Convert an amount in minor units of `from` to minor units of `to` using a
 * decimal rate string (1 FROM = rate TO). Pure integer math, half-even rounding.
 */
export function convert(amountMinor: number, rate: string, from: CurrencyCode, to: CurrencyCode): number {
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(rate);
  if (!m) throw new RangeError(`Invalid rate ${rate}`);
  const SCALE = 100_000_000n;
  let numerator = BigInt(amountMinor) * BigInt(m[1]! + (m[2] ?? '').padEnd(8, '0'));
  let denominator = SCALE;
  const shift = CURRENCIES[to].decimals - CURRENCIES[from].decimals;
  if (shift > 0) numerator *= 10n ** BigInt(shift);
  if (shift < 0) denominator *= 10n ** BigInt(-shift);
  let q = numerator / denominator;
  const r2 = (numerator % denominator) * 2n;
  if (r2 > denominator || (r2 === denominator && q % 2n === 1n)) q += 1n;
  return Number(q);
}

export interface PricedLine extends JournalLineInput {
  fxRate: string;
  baseDebit: number;
  baseCredit: number;
}

export interface JournalCheck {
  ok: boolean;
  errors: string[];
  lines: PricedLine[];
  totalDebit: number;
  totalCredit: number;
  roundingAdjusted: number;
}

/**
 * Price every line in the entity's base currency and verify the entry balances.
 * Rounding differences caused by FX conversion (at most 1 minor unit per foreign
 * line) are absorbed by the largest foreign line on the short side; anything
 * larger is a genuine imbalance and is rejected.
 */
export function checkJournal(
  lines: JournalLineInput[],
  base: CurrencyCode,
  rateFor: (currency: CurrencyCode) => string | undefined,
): JournalCheck {
  const errors: string[] = [];
  const priced: PricedLine[] = lines.map((l, i) => {
    const rate = l.currency === base ? '1' : (l.fxRate ?? rateFor(l.currency));
    if (!rate) {
      errors.push(`Line ${i + 1}: no ${l.currency}/${base} rate available`);
      return { ...l, fxRate: '0', baseDebit: 0, baseCredit: 0 };
    }
    return {
      ...l,
      fxRate: rate,
      baseDebit: convert(l.debit, rate, l.currency, base),
      baseCredit: convert(l.credit, rate, l.currency, base),
    };
  });

  let totalDebit = priced.reduce((a, l) => a + l.baseDebit, 0);
  let totalCredit = priced.reduce((a, l) => a + l.baseCredit, 0);
  let roundingAdjusted = 0;
  const diff = totalDebit - totalCredit;
  const foreign = priced.filter((l) => l.currency !== base);
  if (diff !== 0 && foreign.length > 0 && Math.abs(diff) <= foreign.length) {
    // Prefer trimming the overstated side; otherwise top up the short side.
    const over = diff > 0 ? 'baseDebit' : 'baseCredit';
    const under = diff > 0 ? 'baseCredit' : 'baseDebit';
    const largest = (side: 'baseDebit' | 'baseCredit') =>
      foreign.filter((l) => l[side] > Math.abs(diff)).sort((a, b) => b[side] - a[side])[0];
    const trim = largest(over);
    const topUp = trim ? undefined : largest(under);
    if (trim) trim[over] -= Math.abs(diff);
    if (topUp) topUp[under] += Math.abs(diff);
    if (trim || topUp) {
      roundingAdjusted = Math.abs(diff);
      totalDebit = priced.reduce((a, l) => a + l.baseDebit, 0);
      totalCredit = priced.reduce((a, l) => a + l.baseCredit, 0);
    }
  }
  if (totalDebit !== totalCredit) errors.push(`Entry is out of balance by ${totalDebit - totalCredit} (base minor units)`);
  if (totalDebit === 0) errors.push('Entry total cannot be zero');
  return { ok: errors.length === 0, errors, lines: priced, totalDebit, totalCredit, roundingAdjusted };
}

export interface LedgerAccount {
  code: string;
  name: string;
  type: AccountType;
}
export interface LedgerEntry {
  period: string;
  status: string;
  lines: Array<{ accountCode: string; baseDebit: number; baseCredit: number }>;
}
export interface TrialBalanceRow extends LedgerAccount {
  debit: number;
  credit: number;
  /** Signed in the account's normal direction. */
  balance: number;
}

/**
 * Trial balance up to and including `toPeriod`. Balance sheet accounts are
 * cumulative; income statement accounts only count from `fromPeriod` (the
 * fiscal year start) so the P&L resets every year.
 */
export function trialBalance(
  accounts: LedgerAccount[],
  entries: LedgerEntry[],
  opts: { toPeriod: string; fiscalYearStart: string },
): { rows: TrialBalanceRow[]; totalDebit: number; totalCredit: number; netIncome: number } {
  const byCode = new Map(accounts.map((a) => [a.code, { ...a, debit: 0, credit: 0, balance: 0 }]));
  for (const e of entries) {
    if (e.period > opts.toPeriod) continue;
    for (const l of e.lines) {
      const row = byCode.get(l.accountCode);
      if (!row) continue;
      const pnl = row.type === 'REVENUE' || row.type === 'EXPENSE';
      if (pnl && e.period < opts.fiscalYearStart) continue;
      row.debit += l.baseDebit;
      row.credit += l.baseCredit;
    }
  }
  const rows = [...byCode.values()]
    .map((r) => ({ ...r, balance: normalSide(r.type) === 'DEBIT' ? r.debit - r.credit : r.credit - r.debit }))
    .filter((r) => r.debit !== 0 || r.credit !== 0)
    .sort((a, b) => a.code.localeCompare(b.code));
  const revenue = rows.filter((r) => r.type === 'REVENUE').reduce((a, r) => a + r.balance, 0);
  const expense = rows.filter((r) => r.type === 'EXPENSE').reduce((a, r) => a + r.balance, 0);
  return {
    rows,
    totalDebit: rows.reduce((a, r) => a + r.debit, 0),
    totalCredit: rows.reduce((a, r) => a + r.credit, 0),
    netIncome: revenue - expense,
  };
}

/** Build the mirror image of an entry's lines for a reversal. */
export function reverseLines<T extends { debit: number; credit: number; baseDebit: number; baseCredit: number }>(lines: T[]): T[] {
  return lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit, baseDebit: l.baseCredit, baseCredit: l.baseDebit }));
}
