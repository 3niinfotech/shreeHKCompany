-- =====================================================================
-- RAPNET SYNCHRONIZATION TABLES & PARITY MIGRATION
-- Target Database: Meta DB (e.g., shreehkweb_snj2024)
-- Safe & Idempotent (compatible with MySQL 5.7+, MySQL 8.0+, MariaDB)
-- =====================================================================

SET NAMES utf8mb4;

-- 1. Super Admin RapNet Synchronization Configuration (Meta DB)
CREATE TABLE IF NOT EXISTS `dai_rapnet_sync_config` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `rapnet_id` VARCHAR(100) NOT NULL DEFAULT '',
  `rapnet_username` VARCHAR(150) NOT NULL DEFAULT '',
  `rapnet_password_encrypted` TEXT DEFAULT NULL,
  `rapnet_client_id` VARCHAR(255) NOT NULL DEFAULT '',
  `rapnet_client_secret_encrypted` TEXT DEFAULT NULL,
  `company_ids_json` TEXT DEFAULT NULL,
  `company_remark_map_json` TEXT DEFAULT NULL,
  `group_types_json` TEXT DEFAULT NULL,
  `min_carat` DECIMAL(10,3) DEFAULT NULL,
  `max_carat` DECIMAL(10,3) DEFAULT NULL,
  `labs_json` TEXT DEFAULT NULL,
  `require_non_blank_lab` TINYINT(1) NOT NULL DEFAULT 1,
  `only_upload_permitted` TINYINT(1) NOT NULL DEFAULT 1,
  `only_pending_upload` TINYINT(1) NOT NULL DEFAULT 1,
  `include_memo_as_m` TINYINT(1) NOT NULL DEFAULT 1,
  `remove_unavailable_via_rest` TINYINT(1) NOT NULL DEFAULT 1,
  `replace_all` TINYINT(1) NOT NULL DEFAULT 0,
  `batch_size` INT NOT NULL DEFAULT 200,
  `max_stones_per_run` INT NOT NULL DEFAULT 100,
  `sync_interval_minutes` INT NOT NULL DEFAULT 5,
  `image_base_url` VARCHAR(500) NOT NULL DEFAULT 'https://www.shreehk.com/rapnet.php?sku=',
  `sync_status` ENUM('RUNNING','PAUSED') NOT NULL DEFAULT 'PAUSED',
  `last_run_at` DATETIME DEFAULT NULL,
  `last_run_status` VARCHAR(30) DEFAULT NULL,
  `last_run_message` VARCHAR(500) DEFAULT NULL,
  `updated_by` INT DEFAULT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2. RapNet Synchronization Execution History Logs (Meta DB)
CREATE TABLE IF NOT EXISTS `dai_rapnet_sync_log` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `trigger_type` ENUM('MANUAL','CRON','AUTO') NOT NULL DEFAULT 'MANUAL',
  `status` ENUM('SUCCESS','PARTIAL','FAILED','SKIPPED') NOT NULL DEFAULT 'SUCCESS',
  `rapnet_id` VARCHAR(100) DEFAULT NULL,
  `triggered_by` INT DEFAULT NULL,
  `triggered_by_name` VARCHAR(150) DEFAULT NULL,
  `company_ids_json` TEXT DEFAULT NULL,
  `company_breakdown_json` TEXT DEFAULT NULL,
  `filter_snapshot_json` LONGTEXT DEFAULT NULL,
  `total_matched` INT NOT NULL DEFAULT 0,
  `total_uploaded` INT NOT NULL DEFAULT 0,
  `total_removed` INT NOT NULL DEFAULT 0,
  `total_skipped` INT NOT NULL DEFAULT 0,
  `failed_count` INT NOT NULL DEFAULT 0,
  `skus_json` LONGTEXT DEFAULT NULL,
  `removed_skus_json` LONGTEXT DEFAULT NULL,
  `rapnet_response` TEXT DEFAULT NULL,
  `error_message` TEXT DEFAULT NULL,
  `duration_ms` INT NOT NULL DEFAULT 0,
  `started_at` DATETIME NOT NULL,
  `finished_at` DATETIME NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_rapnet_sync_started` (`started_at`),
  KEY `idx_rapnet_sync_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. Idempotent column parity (MySQL 5.7+ / 8.0+ safe — avoids ADD COLUMN IF NOT EXISTS)
SET @col_sql = (
  SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dai_rapnet_sync_config' AND COLUMN_NAME = 'rapnet_client_id'),
    'SELECT 1',
    'ALTER TABLE `dai_rapnet_sync_config` ADD COLUMN `rapnet_client_id` VARCHAR(255) NOT NULL DEFAULT '''' AFTER `rapnet_password_encrypted`'
  )
);
PREPARE stmt FROM @col_sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_sql = (
  SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dai_rapnet_sync_config' AND COLUMN_NAME = 'rapnet_client_secret_encrypted'),
    'SELECT 1',
    'ALTER TABLE `dai_rapnet_sync_config` ADD COLUMN `rapnet_client_secret_encrypted` TEXT DEFAULT NULL AFTER `rapnet_client_id`'
  )
);
PREPARE stmt FROM @col_sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_sql = (
  SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dai_rapnet_sync_config' AND COLUMN_NAME = 'remove_unavailable_via_rest'),
    'SELECT 1',
    'ALTER TABLE `dai_rapnet_sync_config` ADD COLUMN `remove_unavailable_via_rest` TINYINT(1) NOT NULL DEFAULT 1 AFTER `include_memo_as_m`'
  )
);
PREPARE stmt FROM @col_sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_sql = (
  SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dai_rapnet_sync_config' AND COLUMN_NAME = 'max_stones_per_run'),
    'SELECT 1',
    'ALTER TABLE `dai_rapnet_sync_config` ADD COLUMN `max_stones_per_run` INT NOT NULL DEFAULT 100 AFTER `batch_size`'
  )
);
PREPARE stmt FROM @col_sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

ALTER TABLE `dai_rapnet_sync_log`
  MODIFY COLUMN `trigger_type` ENUM('MANUAL','CRON','AUTO') NOT NULL DEFAULT 'MANUAL';

SET @col_sql = (
  SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dai_rapnet_sync_log' AND COLUMN_NAME = 'total_removed'),
    'SELECT 1',
    'ALTER TABLE `dai_rapnet_sync_log` ADD COLUMN `total_removed` INT NOT NULL DEFAULT 0 AFTER `total_uploaded`'
  )
);
PREPARE stmt FROM @col_sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_sql = (
  SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dai_rapnet_sync_log' AND COLUMN_NAME = 'removed_skus_json'),
    'SELECT 1',
    'ALTER TABLE `dai_rapnet_sync_log` ADD COLUMN `removed_skus_json` LONGTEXT DEFAULT NULL AFTER `skus_json`'
  )
);
PREPARE stmt FROM @col_sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Optional Default Config Seed
INSERT IGNORE INTO `dai_rapnet_sync_config` (
  `id`,
  `rapnet_id`,
  `rapnet_username`,
  `rapnet_password_encrypted`,
  `rapnet_client_id`,
  `rapnet_client_secret_encrypted`,
  `company_ids_json`,
  `company_remark_map_json`,
  `group_types_json`,
  `min_carat`,
  `max_carat`,
  `labs_json`,
  `require_non_blank_lab`,
  `only_upload_permitted`,
  `only_pending_upload`,
  `include_memo_as_m`,
  `remove_unavailable_via_rest`,
  `replace_all`,
  `batch_size`,
  `max_stones_per_run`,
  `sync_interval_minutes`,
  `image_base_url`,
  `sync_status`
) VALUES (
  1,
  '91552',
  '91552',
  NULL,
  '',
  NULL,
  '[1, 3]',
  '{"1":"shreehk","3":"sksm"}',
  '["single"]',
  NULL,
  NULL,
  '[]',
  1,
  1,
  1,
  1,
  1,
  0,
  200,
  100,
  5,
  'https://www.shreehk.com/rapnet.php?sku=',
  'PAUSED'
);
