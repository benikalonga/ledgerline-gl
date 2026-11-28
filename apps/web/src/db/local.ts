import type { Table } from 'dexie';
import type { AccountType, CurrencyCode } from '@ledgerline/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface LegalEntity {
  id: string;
  code: string;
  name: string;
  baseCurrency: CurrencyCode;
  fiscalYearStartMonth: number;
}
export interface Account extends Pending {
  id: string;
  entityCode: string;
  code: string;
  name: string;
  type: AccountType;
  parentCode: string | null;
  postable: boolean;
  active: boolean;
}
export interface EntryLine {
  id: string;
  accountCode: string;
  description?: string | null;
  currency: CurrencyCode;
  debit: number;
  credit: number;
  fxRate: string;
  baseDebit: number;
  baseCredit: number;
}
export interface JournalEntry extends Pending {
  id: string;
  entityCode: string;
  entryNo: number | null;
  date: string;
  period: string;
  memo: string;
  reference?: string | null;
  status: 'POSTED' | 'REVERSED';
  reversalOf?: string | null;
  reversedBy?: string | null;
  totalBase: number;
  createdBy: string;
  lines: EntryLine[];
}
export interface Period extends Pending {
  id: string;
  entityCode: string;
  period: string;
  status: 'OPEN' | 'CLOSED';
  closedBy?: string | null;
}
export interface FxRate {
  id: string;
  date: string;
  from: CurrencyCode;
  to: CurrencyCode;
  rate: string;
}

class LedgerDb extends BaseDb {
  declare entities: Table<LegalEntity, string>;
  declare accounts: Table<Account, string>;
  declare entries: Table<JournalEntry, string>;
  declare periods: Table<Period, string>;
  declare fxRates: Table<FxRate, string>;

  constructor() {
    super('ledgerline');
    this.version(1).stores({
      ...BASE_STORES,
      entities: 'id',
      accounts: 'id, [entityCode+code], entityCode',
      entries: 'id, entityCode, period, date, [entityCode+period]',
      periods: 'id, entityCode',
      fxRates: 'id, [from+to], date',
    });
  }
}

export const db = new LedgerDb();

/** Maps server entity names in the change log to local tables. */
export const ENTITY_TABLES: Record<string, string> = {
  legalEntity: 'entities',
  account: 'accounts',
  journalEntry: 'entries',
  period: 'periods',
  fxRate: 'fxRates',
};

export async function rateFor(from: CurrencyCode, to: CurrencyCode, date: string): Promise<string | undefined> {
  const rates = await db.fxRates.where('[from+to]').equals([from, to]).toArray();
  return rates.filter((r) => r.date <= date).sort((a, b) => b.date.localeCompare(a.date))[0]?.rate;
}
