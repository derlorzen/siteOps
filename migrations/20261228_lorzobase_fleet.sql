CREATE TABLE IF NOT EXISTS lorzobase_instances (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  base_url VARCHAR(255) NOT NULL,
  kind VARCHAR(12) NOT NULL,
  resource_uuid VARCHAR(191) NOT NULL,
  resource_url VARCHAR(1000) NOT NULL,
  api_url VARCHAR(255) NULL,
  server_label VARCHAR(90) NOT NULL DEFAULT '',
  note VARCHAR(220) NOT NULL DEFAULT '',
  configured_version VARCHAR(20) NULL,
  monitor_enabled TINYINT(1) NOT NULL DEFAULT 1,
  backup_max_hours SMALLINT UNSIGNED NOT NULL DEFAULT 36,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lorzobase_state (
  instance_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  status VARCHAR(12) NOT NULL,
  failures INT UNSIGNED NOT NULL DEFAULT 0,
  checked_ms BIGINT NOT NULL,
  known_ms BIGINT NOT NULL,
  reason VARCHAR(120) NULL,
  version VARCHAR(20) NULL,
  backup_try_ms BIGINT NULL,
  backup_read_ms BIGINT NULL,
  backup_known TINYINT(1) NOT NULL DEFAULT 0,
  backup_failed TINYINT(1) NOT NULL DEFAULT 0,
  backup_last_ms BIGINT NULL,
  CONSTRAINT fk_lorzobase_state FOREIGN KEY (instance_id) REFERENCES lorzobase_instances(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lorzobase_checks (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  instance_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  checked_ms BIGINT NOT NULL,
  status VARCHAR(12) NOT NULL,
  response_ms INT UNSIGNED NULL,
  CONSTRAINT fk_lorzobase_checks FOREIGN KEY (instance_id) REFERENCES lorzobase_instances(id) ON DELETE CASCADE,
  INDEX idx_lorzobase_checks_time (instance_id, checked_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lorzobase_alerts (
  instance_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  kind VARCHAR(24) NOT NULL,
  detail VARCHAR(300) NOT NULL,
  opened_ms BIGINT NOT NULL,
  attempt_ms BIGINT NULL,
  notified_ms BIGINT NULL,
  alert_count INT UNSIGNED NOT NULL DEFAULT 0,
  resolved_ms BIGINT NULL,
  PRIMARY KEY (instance_id, kind),
  CONSTRAINT fk_lorzobase_alerts FOREIGN KEY (instance_id) REFERENCES lorzobase_instances(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lorzobase_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  instance_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_ms BIGINT NOT NULL,
  kind VARCHAR(24) NOT NULL,
  resolved TINYINT(1) NOT NULL DEFAULT 0,
  detail VARCHAR(300) NOT NULL,
  CONSTRAINT fk_lorzobase_events FOREIGN KEY (instance_id) REFERENCES lorzobase_instances(id) ON DELETE CASCADE,
  INDEX idx_lorzobase_events_time (instance_id, created_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
