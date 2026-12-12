CREATE INDEX documents_user_name_version_idx
  ON documents (user_id, name, version DESC, created_at DESC);
