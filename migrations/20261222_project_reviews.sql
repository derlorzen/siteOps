CREATE TABLE IF NOT EXISTS project_reviews (
  project_id CHAR(36) PRIMARY KEY,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  payload LONGTEXT NOT NULL,
  expires_at DATETIME NOT NULL,
  response VARCHAR(12) NULL,
  responded_at DATETIME NULL,
  CONSTRAINT fk_review_project FOREIGN KEY (project_id) REFERENCES customer_projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
