-- Apply after 001-reviews.sql in the website database.
CREATE TABLE IF NOT EXISTS ws_review_callbacks (
  callback_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  bot_role ENUM('trial','lifetime') NOT NULL,
  token_hash BINARY(32) NOT NULL UNIQUE,
  expires_at DATETIME(3) NOT NULL,
  opened_at DATETIME(3) NULL,
  claimed_at DATETIME(3) NULL,
  KEY review_callback_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ws_review_nonces (
  nonce CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  expires_at DATETIME(3) NOT NULL,
  KEY review_nonce_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
