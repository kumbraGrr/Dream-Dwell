-- Tablica općina za analitički sloj na karti tržišnih cijena (PostGIS join s MarketPrices).
-- Poligone učitajte iz izvora (npr. shapefile) u stupac geom — očekivani SRID 3765 ili 4326 (API radi oba).

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS "Admin_opcine" (
    "id"          SERIAL PRIMARY KEY,
    "Za_labele"   VARCHAR(50),
    "JMS_IME"     VARCHAR(150),
    "Naziv"       VARCHAR(100),
    -- SRID 3765 (HTRS96/TM) ili 4326 nakon učitavanja — API u MarketPriceController normalizira za join.
    "geom"        geometry
);

CREATE INDEX IF NOT EXISTS "IX_Admin_opcine_geom" ON "Admin_opcine" USING GIST ("geom");

SELECT '"Admin_opcine" spremna (dodajte poligone u geom)' AS status;
