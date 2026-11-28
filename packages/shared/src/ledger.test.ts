import { describe, expect, it } from 'vitest';
import { checkJournal, convert, reverseLines, trialBalance, type JournalLineInput } from './ledger';

const id = () => crypto.randomUUID();
const line = (accountCode: string, debit: number, credit: number, currency: 'USD' | 'CDF' = 'USD', fxRate?: string): JournalLineInput => ({
  id: id(), accountCode, debit, credit, currency, fxRate,
});

describe('convert', () => {
  it('converts with half-even rounding', () => {
    expect(convert(100, '2850.5', 'USD', 'CDF')).toBe(285050);
    expect(convert(285050, '0.00035082', 'CDF', 'USD')).toBe(100);
    expect(convert(1, '0.5', 'USD', 'USD')).toBe(0);
    expect(convert(3, '0.5', 'USD', 'USD')).toBe(2);
  });
  it('handles currencies with different decimals', () => {
    expect(convert(100, '655.957', 'EUR', 'XAF')).toBe(656);
  });
});

describe('checkJournal', () => {
  it('accepts a balanced base-currency entry', () => {
    const r = checkJournal([line('571', 10_000, 0), line('701', 0, 10_000)], 'USD', () => undefined);
    expect(r.ok).toBe(true);
    expect(r.totalDebit).toBe(10_000);
  });

  it('rejects an unbalanced entry', () => {
    const r = checkJournal([line('571', 10_000, 0), line('701', 0, 9_000)], 'USD', () => undefined);
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatch(/out of balance by 1000/);
  });

  it('absorbs FX rounding on the largest foreign line', () => {
    // 3 x 3333 CDF at 0.00035 USD = 1.17 each -> 3.50 vs 3.50 after rounding drift
    const r = checkJournal(
      [line('521', 350, 0, 'USD'), line('701', 0, 3333_00, 'CDF', '0.00035'), line('701', 0, 3333_00, 'CDF', '0.00035'), line('701', 0, 3334_00, 'CDF', '0.00035')],
      'USD',
      () => undefined,
    );
    expect(r.ok).toBe(true);
    expect(r.totalCredit).toBe(350);
  });

  it('requires a rate for foreign lines', () => {
    const r = checkJournal([line('521', 100, 0, 'CDF'), line('701', 0, 100, 'CDF')], 'USD', () => undefined);
    expect(r.ok).toBe(false);
  });
});

describe('trialBalance', () => {
  const accounts = [
    { code: '571', name: 'Cash', type: 'ASSET' as const },
    { code: '701', name: 'Sales', type: 'REVENUE' as const },
    { code: '601', name: 'Purchases', type: 'EXPENSE' as const },
  ];
  it('resets P&L accounts at fiscal year start but keeps balance sheet cumulative', () => {
    const entries = [
      { period: '2025-12', status: 'POSTED', lines: [{ accountCode: '571', baseDebit: 500, baseCredit: 0 }, { accountCode: '701', baseDebit: 0, baseCredit: 500 }] },
      { period: '2026-01', status: 'POSTED', lines: [{ accountCode: '601', baseDebit: 200, baseCredit: 0 }, { accountCode: '571', baseDebit: 0, baseCredit: 200 }] },
    ];
    const tb = trialBalance(accounts, entries, { toPeriod: '2026-01', fiscalYearStart: '2026-01' });
    expect(tb.rows.find((r) => r.code === '571')?.balance).toBe(300);
    expect(tb.rows.find((r) => r.code === '701')).toBeUndefined();
    expect(tb.netIncome).toBe(-200);
  });

  it('a reversal nets the original to zero', () => {
    const lines = [{ debit: 5, credit: 0, baseDebit: 5, baseCredit: 0 }];
    expect(reverseLines(lines)[0]).toEqual({ debit: 0, credit: 5, baseDebit: 0, baseCredit: 5 });
  });
});
