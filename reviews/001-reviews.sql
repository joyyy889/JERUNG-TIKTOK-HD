CREATE TABLE IF NOT EXISTS review_subjects (
  service ENUM('ws', 'tt') NOT NULL,
  subject_id VARBINARY(191) NOT NULL,
  package_id ENUM('trial', 'weekly', 'monthly', 'lifetime') NOT NULL,
  profile_name VARCHAR(255) NOT NULL,
  ws_has_success BOOLEAN NOT NULL DEFAULT FALSE,
  CHECK (service = 'ws' OR package_id <> 'weekly'),
  PRIMARY KEY (service, subject_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS reviews (
  id CHAR(36) NOT NULL PRIMARY KEY,
  service ENUM('ws', 'tt') NOT NULL,
  subject_id VARBINARY(191) NOT NULL,
  display_name VARCHAR(80) NOT NULL,
  rating TINYINT UNSIGNED NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment VARCHAR(300) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE KEY review_per_service_user (service, subject_id),
  KEY review_public_order (service, hidden, created_at, id),
  FOREIGN KEY (service, subject_id) REFERENCES review_subjects(service, subject_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS review_tokens (
  service ENUM('ws', 'tt') NOT NULL,
  subject_id VARBINARY(191) NOT NULL,
  token_hash BINARY(32) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  CHECK (service = 'ws'),
  PRIMARY KEY (service, subject_id),
  UNIQUE KEY review_token_hash (token_hash),
  FOREIGN KEY (service, subject_id) REFERENCES review_subjects(service, subject_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
