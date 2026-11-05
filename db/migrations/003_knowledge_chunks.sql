-- The knowledge index (ADR-0008): one row per chunk of the primer, the Trestle
-- field list, the schema notes, the method rules, the metric definitions, and
-- the dated market summaries, plus the hash of every source file the chunks
-- were built from. Created automatically by `npm run index:knowledge`; kept
-- here so the schema is reviewable.
CREATE TABLE IF NOT EXISTS knowledge_chunks (
  chunk_id VARCHAR(96) NOT NULL,
  source VARCHAR(16) NOT NULL,
  title VARCHAR(128) NOT NULL,
  section VARCHAR(255) NOT NULL,
  term VARCHAR(128) NOT NULL,
  aliases JSON NOT NULL,
  text TEXT NOT NULL,
  meta JSON NOT NULL,
  model VARCHAR(64) NOT NULL,
  text_hash CHAR(16) NOT NULL,
  source_hash CHAR(16) NULL,
  vector JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (chunk_id),
  KEY idx_source (source),
  KEY idx_model (model)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS knowledge_sources (
  name VARCHAR(128) NOT NULL,
  path VARCHAR(255) NOT NULL,
  sha256 CHAR(16) NULL,
  built_at VARCHAR(32) NOT NULL,
  indexed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
