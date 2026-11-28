-- General ledger bounded context.

CREATE TABLE IF NOT EXISTS entities (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  base_currency CHAR(3) NOT NULL,
  fiscal_year_start_month TINYINT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accounts (
  id CHAR(36) NOT NULL PRIMARY KEY,
  entity_code VARCHAR(32) NOT NULL,
  code VARCHAR(10) NOT NULL,
  name VARCHAR(120) NOT NULL,
  type ENUM('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE') NOT NULL,
  parent_code VARCHAR(10) NULL,
  postable TINYINT(1) NOT NULL DEFAULT 1,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_account_code (entity_code, code),
  CONSTRAINT fk_account_entity FOREIGN KEY (entity_code) REFERENCES entities (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fiscal_periods (
  entity_code VARCHAR(32) NOT NULL,
  period CHAR(7) NOT NULL,
  status ENUM('OPEN', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  closed_by VARCHAR(64) NULL,
  closed_at DATETIME(3) NULL,
  PRIMARY KEY (entity_code, period),
  CONSTRAINT fk_period_entity FOREIGN KEY (entity_code) REFERENCES entities (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fx_rates (
  rate_date DATE NOT NULL,
  from_currency CHAR(3) NOT NULL,
  to_currency CHAR(3) NOT NULL,
  rate DECIMAL(18, 8) NOT NULL,
  PRIMARY KEY (from_currency, to_currency, rate_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS journal_entries (
  id CHAR(36) NOT NULL PRIMARY KEY,
  entity_code VARCHAR(32) NOT NULL,
  entry_no INT UNSIGNED NOT NULL,
  entry_date DATE NOT NULL,
  period CHAR(7) NOT NULL,
  memo VARCHAR(250) NOT NULL,
  reference VARCHAR(64) NULL,
  status ENUM('POSTED', 'REVERSED') NOT NULL DEFAULT 'POSTED',
  reversal_of CHAR(36) NULL,
  reversed_by CHAR(36) NULL,
  total_base BIGINT NOT NULL,
  created_by VARCHAR(64) NOT NULL,
  posted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_entry_no (entity_code, entry_no),
  KEY idx_entry_period (entity_code, period),
  CONSTRAINT fk_entry_entity FOREIGN KEY (entity_code) REFERENCES entities (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Lines are immutable once posted; corrections are always new (reversing) entries.
CREATE TABLE IF NOT EXISTS journal_lines (
  id CHAR(36) NOT NULL PRIMARY KEY,
  entry_id CHAR(36) NOT NULL,
  line_no SMALLINT UNSIGNED NOT NULL,
  account_id CHAR(36) NOT NULL,
  description VARCHAR(200) NULL,
  currency CHAR(3) NOT NULL,
  debit BIGINT NOT NULL DEFAULT 0,
  credit BIGINT NOT NULL DEFAULT 0,
  fx_rate DECIMAL(18, 8) NOT NULL,
  base_debit BIGINT NOT NULL DEFAULT 0,
  base_credit BIGINT NOT NULL DEFAULT 0,
  KEY idx_line_account (account_id),
  CONSTRAINT fk_line_entry FOREIGN KEY (entry_id) REFERENCES journal_entries (id),
  CONSTRAINT fk_line_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT chk_line_side CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
