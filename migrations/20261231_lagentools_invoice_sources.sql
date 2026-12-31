CREATE TABLE IF NOT EXISTS lagentools_invoice_sources (
 source_id VARCHAR(19) PRIMARY KEY,
 invoice_item_id CHAR(36) NOT NULL,
 task_key VARCHAR(19) NOT NULL,
 entry_date DATE NOT NULL,
 minutes INT NOT NULL,
 hourly_cents INT NOT NULL,
 INDEX idx_lagentools_source_item (invoice_item_id),
 CONSTRAINT fk_lagentools_source_item FOREIGN KEY (invoice_item_id) REFERENCES invoice_items(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
