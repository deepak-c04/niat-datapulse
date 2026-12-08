CREATE TABLE IF NOT EXISTS analysis_history (
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  record_json TEXT NOT NULL,
  PRIMARY KEY (session_id, run_id)
);

CREATE INDEX IF NOT EXISTS analysis_history_created_at_idx
  ON analysis_history (created_at);

CREATE INDEX IF NOT EXISTS analysis_history_session_created_at_idx
  ON analysis_history (session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS datapulse_request_buckets (
  scope TEXT NOT NULL,
  bucket_start BIGINT NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (scope, bucket_start)
);
