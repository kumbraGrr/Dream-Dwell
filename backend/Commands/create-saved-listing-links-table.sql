-- Spremljeni URL oglasa (bez punog MarketPrice reda).
-- Pokreni jednom na bazi DreamDwell.

CREATE TABLE IF NOT EXISTS "SavedListingLinks" (
    "Id"        SERIAL PRIMARY KEY,
    "Url"       TEXT NOT NULL,
    "Title"     TEXT,
    "Source"    VARCHAR(50) NOT NULL DEFAULT 'njuskalo',
    "CreatedAt" TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_SavedListingLinks_Url"
    ON "SavedListingLinks" ("Url");
