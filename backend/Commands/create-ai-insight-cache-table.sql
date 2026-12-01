-- ============================================================
--  create-ai-insight-cache-table.sql
--  Cache za AI generirana tumačenja lokacije (Zatraži AI tumačenje CTA).
--
--  Pokreni: psql -U postgres -d dreamdwell -f create-ai-insight-cache-table.sql
--
--  Ključ je kompozicija (h3_index | scoring_version | prompt_version | language)
--  spojena u TEXT cache_key. Dodatno provjeravamo payload_hash (SHA-256 nad
--  ulaznim signalom) tako da i nudge u kategorijama / percentilima invalidira
--  cached odgovor — bez bumpanja prompt_version-a.
-- ============================================================

CREATE TABLE IF NOT EXISTS ai_insight_cache (
    cache_key       TEXT        PRIMARY KEY,
    h3_index        TEXT        NOT NULL,
    scoring_version TEXT        NOT NULL,
    prompt_version  TEXT        NOT NULL,
    language        TEXT        NOT NULL,
    payload_hash    TEXT        NOT NULL,
    insight_text    TEXT        NOT NULL,
    model           TEXT        NOT NULL,
    tokens_in       INTEGER,
    tokens_out      INTEGER,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at      TIMESTAMPTZ NOT NULL
);

-- Lookup by hex (npr. za debug "koliko različitih insight-a postoji za ovaj hex").
CREATE INDEX IF NOT EXISTS idx_ai_insight_cache_h3
    ON ai_insight_cache (h3_index, language, prompt_version);

-- Periodicno čišćenje: jedan TIMESTAMPTZ index dovoljan je za WHERE expires_at < NOW().
CREATE INDEX IF NOT EXISTS idx_ai_insight_cache_expires
    ON ai_insight_cache (expires_at);

SELECT 'ai_insight_cache OK' AS status;
