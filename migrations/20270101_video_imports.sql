ALTER TABLE video_studio_final_assets MODIFY COLUMN byte_size BIGINT UNSIGNED NOT NULL;

CREATE TABLE IF NOT EXISTS video_imports (
 id CHAR(36) NOT NULL PRIMARY KEY,
 project_id CHAR(36) NOT NULL,
 target_id CHAR(36) NULL,
 filename VARCHAR(160) NOT NULL,
 title VARCHAR(100) NOT NULL,
 byte_size BIGINT UNSIGNED NOT NULL,
 received BIGINT UNSIGNED NOT NULL DEFAULT 0,
 completed_job CHAR(36) NULL,
 updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 INDEX pending_imports (completed_job, updated_at),
 FOREIGN KEY (project_id) REFERENCES video_studio_projects(id) ON DELETE CASCADE,
 FOREIGN KEY (completed_job) REFERENCES video_studio_jobs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS video_import_parts (
 import_id CHAR(36) NOT NULL,
 part_number INT UNSIGNED NOT NULL,
 sha256 CHAR(64) NOT NULL,
 body MEDIUMBLOB NOT NULL,
 PRIMARY KEY (import_id, part_number),
 FOREIGN KEY (import_id) REFERENCES video_imports(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
