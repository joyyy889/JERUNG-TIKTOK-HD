-- Optional, additive and idempotent upgrade-date projection for WS reviews.
-- Existing review timestamps/content and subscription tables stay untouched.
CREATE TABLE IF NOT EXISTS ws_review_package_upgrades (
  subject_id VARBINARY(191) NOT NULL PRIMARY KEY,
  package_id ENUM('weekly','monthly','lifetime') NOT NULL,
  upgraded_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
