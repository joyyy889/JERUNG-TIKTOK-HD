-- Apply in the website database after 001 and 002. Retain acknowledged rows
-- permanently: a review edit must never recreate a reward.
CREATE TABLE IF NOT EXISTS ws_review_rewards (
  lid VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  created_at DATETIME(3) NOT NULL,
  acknowledged_at DATETIME(3) NULL,
  KEY reward_pending (acknowledged_at, created_at, lid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
