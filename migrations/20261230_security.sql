CREATE TABLE IF NOT EXISTS security_sources (
  id CHAR(36) NOT NULL PRIMARY KEY,
  site_id CHAR(36) UNIQUE,
  token_hash BINARY(32) UNIQUE,
  last_report DATETIME NULL,
  CONSTRAINT fk_security_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO security_sources(id) VALUES ('local');

CREATE TABLE IF NOT EXISTS security_reports (
  source_id CHAR(36) NOT NULL,
  batch_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  received_at DATETIME NOT NULL,
  config_hits INT UNSIGNED NOT NULL,
  archive_hits INT UNSIGNED NOT NULL,
  admin_hits INT UNSIGNED NOT NULL,
  login_hits INT UNSIGNED NOT NULL,
  tripwire_hits INT UNSIGNED NOT NULL,
  limited_hits INT UNSIGNED NOT NULL,
  PRIMARY KEY (source_id,batch_id),
  INDEX idx_security_timeline (received_at,source_id),
  INDEX idx_security_site_time (source_id,received_at),
  CONSTRAINT fk_security_source FOREIGN KEY (source_id) REFERENCES security_sources(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
