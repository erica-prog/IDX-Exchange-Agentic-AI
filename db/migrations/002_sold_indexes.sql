-- Indexes for searching closed sales as homes (ADR-0007, decision D13).
--   idx_sold_city_close:   the filtered sold-homes search and the market queries (City, CloseDate window)
--   idx_sold_listing_key:  "#2" details, sold ids, and the sold/active cross-links (ListingKey)
-- Without them each query scans all 74,000 rows (about 170 ms locally).
-- Apply once; MySQL has no CREATE INDEX IF NOT EXISTS, so a second run reports a duplicate key name.
-- Reloading db/california_sold.sql recreates the table without these indexes: run this file again afterwards.
-- The table is MyISAM, so each CREATE INDEX holds a table write lock while it builds (a few seconds); run it while the gateway is idle.
CREATE INDEX idx_sold_city_close ON california_sold (City, CloseDate);
CREATE INDEX idx_sold_listing_key ON california_sold (ListingKey);

-- Revert:
--   DROP INDEX idx_sold_city_close ON california_sold;
--   DROP INDEX idx_sold_listing_key ON california_sold;
