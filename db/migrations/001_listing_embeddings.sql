-- Embeddings for active listings and the sentences of their remarks.
-- Created automatically by `npm run index:embeddings`; kept here so the schema is reviewable.
CREATE TABLE IF NOT EXISTS listing_embeddings (
  listing_id VARCHAR(32) NOT NULL,
  kind ENUM('listing', 'sentence') NOT NULL,
  seq SMALLINT NOT NULL DEFAULT 0,
  model VARCHAR(64) NOT NULL,
  text_hash CHAR(16) NOT NULL,
  text TEXT NULL,
  vector JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (listing_id, kind, seq),
  KEY idx_model (model)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
