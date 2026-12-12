ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS storage_key TEXT,
  ADD COLUMN IF NOT EXISTS error_message TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS documents_user_name_hash_idx
  ON documents (user_id, name, content_hash)
  WHERE content_hash IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS documents_one_processing_version_idx
  ON documents (user_id, name)
  WHERE status = 'processing';
