-- TikTok (TT) entitlement ledger for the website.
--
-- The WhatsApp ledger lives in the bot database. TikTok customers are Google
-- identities on this site and their quota has to be debited inside the same
-- MySQL transaction that records the local session, so the authoritative
-- store lives here.
--
-- Additive only. No existing customer, review, subscription or payment
-- record is changed.

CREATE TABLE IF NOT EXISTS tt_accounts (
  customer_id VARCHAR(128) NOT NULL,
  plan ENUM('trial','monthly','lifetime') NOT NULL DEFAULT 'trial',
  processed INT UNSIGNED NOT NULL DEFAULT 0,
  expires_at BIGINT UNSIGNED NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (customer_id),
  CONSTRAINT tt_accounts_monthly_expiry
    CHECK (plan <> 'monthly' OR (expires_at IS NOT NULL AND expires_at > 0))
) ENGINE=InnoDB CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- One row per successful video. The primary key is the idempotency guard, so
-- a replayed settlement can never debit the same video twice. The rows are
-- also the trial window: a trial credit is spent for 24 hours from the
-- success that used it.
CREATE TABLE IF NOT EXISTS tt_jobs (
  customer_id VARCHAR(128) NOT NULL,
  job_id CHAR(36) NOT NULL,
  plan ENUM('trial','monthly','lifetime') NOT NULL,
  processed_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (customer_id, job_id),
  KEY tt_jobs_window (customer_id, processed_at),
  CONSTRAINT tt_jobs_account FOREIGN KEY (customer_id)
    REFERENCES tt_accounts(customer_id) ON DELETE CASCADE
) ENGINE=InnoDB CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
