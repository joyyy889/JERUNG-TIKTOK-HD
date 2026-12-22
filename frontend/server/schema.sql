CREATE TABLE IF NOT EXISTS hd_profiles (
  admin_id VARCHAR(128) PRIMARY KEY,
  referral CHAR(32) NOT NULL UNIQUE,
  recipient VARCHAR(120) NOT NULL DEFAULT '',
  whatsapp VARCHAR(15) NOT NULL DEFAULT '',
  qr MEDIUMBLOB,
  avatar MEDIUMBLOB,
  revision INT UNSIGNED NOT NULL DEFAULT 1
) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS hd_requests (
  id CHAR(36) PRIMARY KEY,
  admin_id VARCHAR(128) NOT NULL,
  customer_id VARCHAR(128) NOT NULL,
  email VARCHAR(254) NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  whatsapp VARCHAR(15) NOT NULL,
  package_id ENUM('Monthly','Lifetime') NOT NULL,
  amount_sen INT UNSIGNED NOT NULL,
  recipient VARCHAR(120) NOT NULL,
  receipt MEDIUMBLOB NOT NULL,
  status ENUM('pending','activated','rejected') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX (admin_id, created_at), INDEX (created_at),
  FOREIGN KEY (admin_id) REFERENCES hd_profiles(admin_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
