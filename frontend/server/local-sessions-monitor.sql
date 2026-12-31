-- Phase 3 additive migration: apply AFTER local-sessions.sql, in staging only.
-- Re-runnable on MySQL 8; index additions are DDL (not rolled back as a unit).
-- Verify available disk space and schedule DDL with the database operator.
SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='hd_local_jobs' AND index_name='hd_local_monitor_active'),
  'SELECT 1', 'CREATE INDEX hd_local_monitor_active ON hd_local_jobs (state,expires_ms)');
PREPARE hd_local_ddl FROM @ddl;
EXECUTE hd_local_ddl;
DEALLOCATE PREPARE hd_local_ddl;
SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='hd_local_jobs' AND index_name='hd_local_monitor_success'),
  'SELECT 1', 'CREATE INDEX hd_local_monitor_success ON hd_local_jobs (state,finished_ms)');
PREPARE hd_local_ddl FROM @ddl;
EXECUTE hd_local_ddl;
DEALLOCATE PREPARE hd_local_ddl;
