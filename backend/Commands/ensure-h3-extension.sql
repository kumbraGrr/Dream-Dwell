-- Uključi H3 funkcije u PostgreSQL (h3_lat_lng_to_cell, h3_cell_to_boundary, …).
--
-- Preduvjet: instaliran paket h3-pg za vašu verziju Postgresa, npr.:
--   Debian/Ubuntu: sudo apt install postgresql-16-h3   (broj prilagoditi verziji)
--   Izvor: https://github.com/zachasme/h3-pg
--
-- Windows (native PostgreSQL): najčešće build h3-pg iz izvora ili WSL2 + apt gore.
-- Bez ekstenzije API i dalje radi presjeka hex+općina uz „najbliži centar hexa” (fallback).

CREATE EXTENSION IF NOT EXISTS h3;

SELECT 'h3 ekstenzija aktivna' AS status;
