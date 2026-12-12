ALTER TABLE documents
  RENAME COLUMN storage_key TO file_path;

ALTER TABLE documents
  ADD COLUMN page_count INTEGER
    CHECK (page_count IS NULL OR page_count BETWEEN 1 AND 300);
