import { randomUUID } from 'node:crypto';
import { emit } from '../sync/engine';
import { pool, withTx } from './pool';

/**
 * Seeds one demo legal entity with a SYSCOHADA-inspired chart of accounts.
 * All names are placeholders - replace ORG_NAME / ENTITY codes with your own.
 */
const ENTITY = { code: 'ENT_001', name: 'ORG_NAME', base: 'USD' };

const CHART: Array<[string, string, string, string | null, boolean]> = [
  ['1', 'Capital accounts', 'EQUITY', null, false],
  ['101', 'Share capital', 'EQUITY', '1', true],
  ['121', 'Retained earnings', 'EQUITY', '1', true],
  ['16', 'Borrowings', 'LIABILITY', null, false],
  ['162', 'Bank loans', 'LIABILITY', '16', true],
  ['2', 'Fixed assets', 'ASSET', null, false],
  ['244', 'Equipment', 'ASSET', '2', true],
  ['4', 'Third-party accounts', 'ASSET', null, false],
  ['401', 'Suppliers', 'LIABILITY', '4', true],
  ['411', 'Customers', 'ASSET', '4', true],
  ['443', 'VAT collected', 'LIABILITY', '4', true],
  ['445', 'VAT recoverable', 'ASSET', '4', true],
  ['5', 'Treasury', 'ASSET', null, false],
  ['521', 'Bank - USD', 'ASSET', '5', true],
  ['522', 'Bank - CDF', 'ASSET', '5', true],
  ['571', 'Cash on hand', 'ASSET', '5', true],
  ['6', 'Expenses', 'EXPENSE', null, false],
  ['601', 'Purchases of goods', 'EXPENSE', '6', true],
  ['622', 'Rent', 'EXPENSE', '6', true],
  ['661', 'Salaries', 'EXPENSE', '6', true],
  ['676', 'FX losses', 'EXPENSE', '6', true],
  ['7', 'Revenue', 'REVENUE', null, false],
  ['701', 'Sales of goods', 'REVENUE', '7', true],
  ['706', 'Services rendered', 'REVENUE', '7', true],
  ['776', 'FX gains', 'REVENUE', '7', true],
];

async function main(): Promise<void> {
  await withTx(async (conn) => {
    await conn.query('INSERT IGNORE INTO entities (code, name, base_currency) VALUES (?, ?, ?)', [ENTITY.code, ENTITY.name, ENTITY.base]);
    for (const [code, name, type, parentCode, postable] of CHART) {
      const [exists] = await conn.query('SELECT id FROM accounts WHERE entity_code = ? AND code = ?', [ENTITY.code, code]);
      if (exists) continue;
      const id = randomUUID();
      await conn.query(
        'INSERT INTO accounts (id, entity_code, code, name, type, parent_code, postable) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, ENTITY.code, code, name, type, parentCode, postable ? 1 : 0],
      );
      await emit(conn, [{ entity: 'account', id, scope: ENTITY.code, data: { id, entityCode: ENTITY.code, code, name, type, parentCode, postable, active: true } }]);
    }
    await emit(conn, [{ entity: 'legalEntity', id: ENTITY.code, scope: ENTITY.code, data: { id: ENTITY.code, code: ENTITY.code, name: ENTITY.name, baseCurrency: ENTITY.base, fiscalYearStartMonth: 1 } }]);
    // Illustrative rates only - load real rates from your treasury feed.
    for (const [date, rate] of [['2026-01-01', '0.00035'], ['2026-06-01', '0.00034']] as const) {
      await conn.query('INSERT IGNORE INTO fx_rates (rate_date, from_currency, to_currency, rate) VALUES (?, ?, ?, ?)', [date, 'CDF', 'USD', rate]);
      await emit(conn, [{ entity: 'fxRate', id: `CDF-USD-${date}`, data: { id: `CDF-USD-${date}`, date, from: 'CDF', to: 'USD', rate } }]);
    }
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
