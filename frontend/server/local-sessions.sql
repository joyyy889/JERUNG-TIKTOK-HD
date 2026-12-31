-- Additive opt-in migration. No existing customer, subscription, or payment
-- records are changed. Run only when the authoritative host hooks are ready.
CREATE TABLE IF NOT EXISTS hd_local_locks (
 customer_id VARCHAR(128) PRIMARY KEY
) ENGINE=InnoDB CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE IF NOT EXISTS hd_local_jobs (
 customer_id VARCHAR(128) NOT NULL,
 job_id CHAR(36) NOT NULL,
 plan ENUM('trial','monthly','lifetime') NOT NULL,
 size_bytes BIGINT UNSIGNED NOT NULL,
 method ENUM('jerung','hdr','resolution') NOT NULL,
 target ENUM('720p','1080p','1440p','2160p') NOT NULL,
 codec_mode ENUM('original','optimized') NOT NULL,
 format ENUM('mp4','mov') NOT NULL,
 expires_ms BIGINT UNSIGNED NOT NULL,
 state ENUM('reserved','success','cancelled','failed','expired') NOT NULL,
 finished_ms BIGINT UNSIGNED,
 PRIMARY KEY(customer_id,job_id),
 INDEX hd_local_active(customer_id,state,expires_ms)
) ENGINE=InnoDB CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
