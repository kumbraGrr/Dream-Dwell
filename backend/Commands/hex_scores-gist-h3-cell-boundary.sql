-- Ubrzanje hex-opcina-cross i sličnih upita: točka u poligonu ćelije (ST_Contains) koristi GiST.
-- Preduvjet: CREATE EXTENSION h3; i hex_scores.h3_index kompatibilan s ::h3index
--
-- Napomena: CREATE INDEX CONCURRENTLY ne smije unutar transakcije (pgAdmin i mnogi alati šalju BEGIN/COMMIT).
-- Ova verzija koristi običan CREATE INDEX da radi i u transakciji (kraće zaključava tablicu pri izgradnji).
--
-- Za veliku produkciju bez dužeg locka, ručno u psql s autocommitom (jedna naredba, bez BEGIN):
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_hex_scores_h3_boundary_4326_gist ON hex_scores
--   USING GIST (ST_SetSRID((h3_cell_to_boundary(h3_index::h3index))::geometry, 4326));

CREATE INDEX IF NOT EXISTS idx_hex_scores_h3_boundary_4326_gist
ON hex_scores
USING GIST (ST_SetSRID((h3_cell_to_boundary(h3_index::h3index))::geometry, 4326));

ANALYZE hex_scores;
