-- The email outbox (ADR-0009): one row per drafted email, moving
-- pending_approval -> approved -> sending -> sent | failed (or cancelled).
-- The draft id is the idempotency key. Rows hold the recipient and both
-- bodies because sending needs them; they are purged after 30 days.
-- Created automatically on first use; kept here so the schema is reviewable.
CREATE TABLE IF NOT EXISTS email_outbox (
  draft_id VARCHAR(24) NOT NULL,
  owner CHAR(12) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  recipient VARCHAR(254) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  body MEDIUMTEXT NOT NULL,
  body_text MEDIUMTEXT NULL,
  content_hash CHAR(64) NOT NULL,
  status ENUM('pending_approval','approved','sending','sent','failed','cancelled') NOT NULL,
  attempts TINYINT NOT NULL DEFAULT 0,
  last_error VARCHAR(64) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  sent_at BIGINT NULL,
  PRIMARY KEY (draft_id),
  KEY idx_owner_sent (owner, status, sent_at),
  KEY idx_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
