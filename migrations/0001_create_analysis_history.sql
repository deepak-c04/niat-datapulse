CREATE TABLE IF NOT EXISTS analysis_history (
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  record_json TEXT NOT NULL,
  PRIMARY KEY (session_id, run_id)
);

CREATE INDEX IF NOT EXISTS analysis_history_session_created
  ON analysis_history (session_id, created_at DESC);
