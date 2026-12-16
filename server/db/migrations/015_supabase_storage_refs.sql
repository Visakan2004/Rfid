-- 015_supabase_storage_refs.sql
-- Adds non-destructive Supabase Storage object references for dataset imports,
-- generated reports, and online SQLite database backups.

ALTER TABLE dataset_imports ADD COLUMN storage_bucket TEXT;
ALTER TABLE dataset_imports ADD COLUMN storage_path TEXT;

ALTER TABLE reports ADD COLUMN storage_bucket TEXT;
ALTER TABLE reports ADD COLUMN storage_path TEXT;

CREATE TABLE IF NOT EXISTS database_backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name TEXT NOT NULL,
  storage_bucket TEXT,
  storage_path TEXT,
  local_path TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'completed',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_email TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_db_backups_created ON database_backups(created_at DESC);
