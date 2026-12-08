-- D1 Database Schema for remove-photo-bg
-- Run: wrangler d1 execute remove-bg-db --file=./schema.sql --remote

-- Users table (minimal, auth handled externally)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  tier TEXT NOT NULL DEFAULT 'free', -- 'free' | 'vip'
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- User quotas (daily limits)
CREATE TABLE IF NOT EXISTS user_quotas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  period TEXT NOT NULL, -- 'daily' | 'monthly'
  used_count INTEGER NOT NULL DEFAULT 0,
  max_count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id, period)
);

-- Batch jobs
CREATE TABLE IF NOT EXISTS batch_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL, -- 'queued' | 'processing' | 'completed' | 'failed' | 'canceled'
  total_images INTEGER NOT NULL,
  completed_images INTEGER NOT NULL DEFAULT 0,
  failed_images INTEGER NOT NULL DEFAULT 0,
  model_id TEXT NOT NULL,
  preset_id TEXT,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(user_id, idempotency_key)
);

-- Batch job items (individual images in a batch)
CREATE TABLE IF NOT EXISTS batch_job_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  image_index INTEGER NOT NULL,
  upload_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'processing' | 'completed' | 'failed'
  result_key TEXT,
  error_message TEXT,
  processing_ms INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  FOREIGN KEY (job_id) REFERENCES batch_jobs(id) ON DELETE CASCADE
);

-- Uploads (track user uploads)
CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT,
  status TEXT NOT NULL DEFAULT 'uploaded', -- 'uploaded' | 'processing' | 'completed' | 'failed'
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Export results (processed images ready for download)
CREATE TABLE IF NOT EXISTS export_results (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  job_id TEXT,
  r2_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  format TEXT NOT NULL, -- 'png' | 'webp' | 'jpeg'
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  download_count INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (job_id) REFERENCES batch_jobs(id)
);

-- Usage ledger (billing/quota tracking with idempotency)
CREATE TABLE IF NOT EXISTS usage_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  job_id TEXT,
  operation TEXT NOT NULL, -- 'batch_inference' | 'single_inference' | 'export' | 'credit_purchase'
  image_count INTEGER NOT NULL DEFAULT 1,
  credits_used INTEGER NOT NULL DEFAULT 0,
  metadata TEXT, -- JSON
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (job_id) REFERENCES batch_jobs(id)
);

-- Webhook events (for billing provider callbacks)
CREATE TABLE IF NOT EXISTS webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL, -- 'polar' | 'lemonsqueezy' | 'paddle'
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload TEXT NOT NULL, -- JSON
  processed INTEGER NOT NULL DEFAULT 0, -- 0 = pending, 1 = processed
  created_at INTEGER NOT NULL,
  processed_at INTEGER,
  UNIQUE(provider, event_id)
);

-- Model manifest cache (for versioned model configs)
CREATE TABLE IF NOT EXISTS model_manifest_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version INTEGER NOT NULL UNIQUE,
  manifest_json TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_batch_jobs_user ON batch_jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_batch_job_items_job ON batch_job_items(job_id, image_index);
CREATE INDEX IF NOT EXISTS idx_uploads_user ON uploads(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_exports_user ON export_results(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_user ON usage_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_idempotency ON usage_ledger(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_webhook_provider ON webhook_events(provider, event_id);