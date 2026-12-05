-- ============================================================
--  hex_scores_schema.sql — H3 hex precomputed scores
--  Pokreni: psql -U postgres -d dreamdwell -f hex_scores_schema.sql
-- ============================================================

CREATE EXTENSION IF NOT EXISTS h3;

CREATE TABLE IF NOT EXISTS hex_scores (
    h3_index             TEXT             PRIMARY KEY,
    resolution           SMALLINT         NOT NULL DEFAULT 9,
    center_lat           DOUBLE PRECISION NOT NULL,
    center_lon           DOUBLE PRECISION NOT NULL,
    total_score          NUMERIC(4,2),
    percentile_rank      NUMERIC(5,2),
    category_scores      JSONB,
    score_mobility       NUMERIC(4,2),
    score_amenities      NUMERIC(4,2),
    score_education      NUMERIC(4,2),
    score_health         NUMERIC(4,2),
    score_environment    NUMERIC(4,2),
    score_safety         NUMERIC(4,2),
    computed_at          TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
    scoring_version      TEXT             NOT NULL DEFAULT '1.0'
);

CREATE INDEX IF NOT EXISTS idx_hex_latlon
    ON hex_scores (center_lat, center_lon);

CREATE INDEX IF NOT EXISTS idx_hex_total
    ON hex_scores (total_score DESC);

CREATE INDEX IF NOT EXISTS idx_hex_resolution
    ON hex_scores (resolution, scoring_version);

CREATE INDEX IF NOT EXISTS idx_hex_categories
    ON hex_scores USING GIN (category_scores);

-- PERCENT_RANK * 100 mora biti numeric prije ROUND (PostgreSQL)
CREATE OR REPLACE VIEW hex_scores_ranked AS
SELECT
    h3_index,
    center_lat,
    center_lon,
    total_score,
    resolution,
    scoring_version,
    computed_at,
    category_scores,
    score_mobility,
    score_amenities,
    score_education,
    score_health,
    score_environment,
    score_safety,
    ROUND(
        (
            PERCENT_RANK() OVER (
                PARTITION BY resolution, scoring_version
                ORDER BY total_score
            ) * 100
        )::numeric,
        1
    ) AS percentile_rank,
    NTILE(10) OVER (
        PARTITION BY resolution, scoring_version
        ORDER BY total_score
    ) AS decile
FROM hex_scores;

CREATE TABLE IF NOT EXISTS scoring_metadata (
    scoring_version TEXT             PRIMARY KEY,
    hex_count       INTEGER,
    resolution      SMALLINT,
    bbox_south      DOUBLE PRECISION,
    bbox_west       DOUBLE PRECISION,
    bbox_north      DOUBLE PRECISION,
    bbox_east       DOUBLE PRECISION,
    avg_score       NUMERIC(4,2),
    min_score       NUMERIC(4,2),
    max_score       NUMERIC(4,2),
    computed_at     TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
    notes           TEXT
);

CREATE TABLE IF NOT EXISTS location_score_cache (
    id              BIGSERIAL     PRIMARY KEY,
    lat             NUMERIC(10,7) NOT NULL,
    lon             NUMERIC(10,7) NOT NULL,
    h3_index_r9     TEXT,
    h3_index_r10    TEXT,
    total_score     NUMERIC(4,2),
    category_scores JSONB,
    computed_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    scoring_version TEXT          NOT NULL DEFAULT '1.0',
    UNIQUE (lat, lon, scoring_version)
);

-- Zone-specific percentile ranks (Grad Zagreb vs Županija itd.)
-- Ovisi o PostGIS + tablici Admin_aras(area_key, geom SRID=3765).
CREATE TABLE IF NOT EXISTS hex_zone_ranks (
    h3_index        TEXT        NOT NULL,
    resolution      SMALLINT    NOT NULL,
    scoring_version TEXT        NOT NULL,
    zone_key        TEXT        NOT NULL,
    percentile_rank NUMERIC(5,2),
    decile          SMALLINT,
    computed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (h3_index, resolution, scoring_version, zone_key)
);

CREATE INDEX IF NOT EXISTS idx_hex_zone_ranks_lookup
    ON hex_zone_ranks (resolution, scoring_version, zone_key);

SELECT 'hex_scores schema OK' AS status;
