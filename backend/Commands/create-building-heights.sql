-- Visine zgrada iz DGU multisenzorskog snimanja (DMP − DMR)
-- ══════════════════════════════════════════════════════════
--
-- ZAŠTO ZASEBNA TABLICA, A NE STUPAC NA "Buildings"
-- ─────────────────────────────────────────────────
-- "Buildings" je OSM izvoz (osm_id, fclass, type, name). DGU tlocrti su
-- ODVOJENO MJERENJE — obrisi objekata iz zračnog snimanja, ne isti poligoni.
-- Spajanje po preklapanju bilo bi lossy u oba smjera: OSM ima zgrade koje DGU
-- nema (novije, ucrtane ručno) i obrnuto (nadstrešnice, šupe koje OSM ne mapira,
-- a sjenu bacaju). Svaki takav spoj tiho gubi retke, a rezultat i dalje izgleda
-- uredno.
--
-- Ova tablica nosi I geometriju I visinu, pa se 3D scena može hraniti IZ NJE
-- bez ijednog spajanja. "Buildings" ostaje netaknut i ništa postojeće ne puca.
--
-- ŠTO ZNAČE VISINE
-- ────────────────
--   z_min    apsolutna visina NAJNIŽE točke objekta (m n.m.) — teren pod njim
--   z_max    apsolutna visina NAJVIŠE točke (m n.m.) — sljeme/vrh
--   z_delta  z_max − z_min = VISINA OBJEKTA. To je broj za ekstruziju.
--
-- Dvije zamke koje treba znati prije nego se brojka pokaže korisniku:
--   1. Na kosom terenu je z_min najniža točka, pa z_delta PRECJENJUJE visinu
--      gledano s uzbrdne strane. Za sjene je to na strani sigurnosti.
--   2. Snimanje hvata i dimnjake, antene i liftovske kućice, pa pojedina
--      z_delta zna biti nekoliko metara viša od stvarne visine krova.
-- Ni jedno ni drugo se NE ispravlja ovdje — ulazni podatak se ne uljepšava.
-- Filtriranje (npr. šupe ispod 2 m) je odluka upita, ne uvoza.
--
-- ULAZ
-- ────
-- Očekuje staging tablicu `dgu_buildings_raw` koju je napravio ogr2ogr
-- (postupak je u chatu / PLAN-analiza-v5). Ako je nema, skripta glasno pada
-- umjesto da ostavi praznu tablicu koja izgleda kao uspjeh.
--
-- Idempotentno: sigurno je pokrenuti više puta. Ponovno pokretanje = čist
-- ponovni uvoz iz staginga.

BEGIN;

SET LOCAL search_path TO public;

-- ── 0. Ulaz mora postojati ───────────────────────────────────────────────────
DO $guard$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'dgu_buildings_raw'
    ) THEN
        RAISE EXCEPTION
            'Nema tablice dgu_buildings_raw — prvo pokreni ogr2ogr uvoz GeoJSON-a.';
    END IF;
END
$guard$;

-- ── 1. Ciljna tablica ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "BuildingHeights" (
    id          bigserial PRIMARY KEY,
    -- OBJECTID iz DGU izvora. NIJE jedinstven po definiciji izvora, pa nije
    -- primarni ključ — ali je jedina poveznica natrag na original.
    objectid    integer NULL,
    geom        geometry(MultiPolygon, 3765) NOT NULL,
    z_min       double precision NULL,
    z_max       double precision NULL,
    -- Visina objekta u metrima. Jedini stupac koji 3D scena stvarno treba.
    z_delta     double precision NOT NULL,
    -- PAŽNJA: `SArea` iz DGU-a NIJE tlocrtna površina.
    -- Provjereno na uzorku: SArea = 3127,8 dok ST_Area(geom) daje 1249,8 m²
    -- (a `ST_Area(geography)` nad izvornim WGS84 daje 1250,0 — dakle
    -- reprojekcija je točna, brojka se razlikuje zbog značenja). Odnosi se na
    -- 3D površinu plašta (krov + zidovi): 1249,8 tlocrt + 216,4 m opsega ×
    -- ~4,2 m visine + krov ≈ 3400, što se poklapa.
    -- Za „odbaci šupe ispod 12 m²" koristi ST_Area(geom), NIKAD s_area —
    -- razlika je 2,5× i filtar bi tiho propuštao krivo.
    s_area      double precision NULL,
    volume      double precision NULL,
    godina_izv  text NULL,
    izvor       text NULL
);

COMMENT ON TABLE "BuildingHeights" IS
    'DGU multisenzorsko snimanje: tlocrti objekata s visinom (z_delta = z_max - z_min).';
COMMENT ON COLUMN "BuildingHeights".z_delta IS
    'Visina objekta u metrima (z_max - z_min). Na kosom terenu precjenjuje visinu s uzbrdne strane.';
COMMENT ON COLUMN "BuildingHeights".z_min IS
    'Apsolutna visina najniže točke, m n.m. Nije visina objekta.';

-- ── 2. Čist ponovni uvoz ─────────────────────────────────────────────────────
-- TRUNCATE, ne DELETE: tablica je izvedena iz staginga i nema ništa svoje.
TRUNCATE TABLE "BuildingHeights" RESTART IDENTITY;

INSERT INTO "BuildingHeights"
    (objectid, geom, z_min, z_max, z_delta, s_area, volume, godina_izv, izvor)
SELECT
    r.objectid,
    g.geom,
    r.z_min,
    r.z_max,
    r.z_delta,
    r.sarea,
    r.volume,
    r.godina_izv,
    r.izvor
FROM dgu_buildings_raw AS r
CROSS JOIN LATERAL (
    SELECT ST_Multi(
        -- ST_MakeValid zna vratiti GeometryCollection (poligon + linija koja je
        -- ostala od samopresjeka). CollectionExtract(...,3) uzima samo poligone;
        -- bez toga INSERT pada na tipu, i to tek na tisućitom retku.
        ST_CollectionExtract(
            ST_MakeValid(ST_Force2D(r.geom)),
            3
        )
    ) AS geom
) AS g
WHERE r.geom IS NOT NULL
  AND NOT ST_IsEmpty(g.geom)
  -- Visina je JEDINI razlog zbog kojeg ova tablica postoji. Redak bez nje je
  -- tlocrt koji već imamo u "Buildings" — ne treba nam drugi put.
  AND r.z_delta IS NOT NULL
  AND r.z_delta > 0;

-- ── 3. Indeksi ───────────────────────────────────────────────────────────────
-- Prostorni: svaki upit je „što je u krugu od X metara oko točke".
CREATE INDEX IF NOT EXISTS "IX_BuildingHeights_geom"
    ON "BuildingHeights" USING GIST (geom);

-- Natrag na izvor pri provjerama podataka.
CREATE INDEX IF NOT EXISTS "IX_BuildingHeights_objectid"
    ON "BuildingHeights" (objectid);

ANALYZE "BuildingHeights";

-- ── 4. Samoprovjera ──────────────────────────────────────────────────────────
-- Skripta mora GLASNO pasti ako je uvoz prošao a podatak nije sjeo. Prazna
-- tablica bez greške je najgori mogući ishod: izgleda kao uspjeh, a 3D scena
-- tiho ostaje bez zgrada.
DO $verify$
DECLARE
    v_rows      bigint;
    v_raw       bigint;
    v_bad_srid  bigint;
    v_invalid   bigint;
    v_median    double precision;
BEGIN
    SELECT count(*) INTO v_rows FROM "BuildingHeights";
    SELECT count(*) INTO v_raw  FROM dgu_buildings_raw;

    IF v_rows = 0 THEN
        RAISE EXCEPTION 'BuildingHeights je prazan iako dgu_buildings_raw ima % redaka.', v_raw;
    END IF;

    SELECT count(*) INTO v_bad_srid
    FROM "BuildingHeights" WHERE ST_SRID(geom) <> 3765;
    IF v_bad_srid > 0 THEN
        RAISE EXCEPTION 'SRID nije 3765 u % redaka — ogr2ogr nije reprojicirao.', v_bad_srid;
    END IF;

    SELECT count(*) INTO v_invalid
    FROM "BuildingHeights" WHERE NOT ST_IsValid(geom);
    IF v_invalid > 0 THEN
        RAISE EXCEPTION 'Neispravna geometrija u % redaka — ST_MakeValid nije pomogao.', v_invalid;
    END IF;

    -- Zdravorazumska provjera visine. Medijan zgrade u Zagrebu je oko 6–12 m;
    -- ako ispadne 0,004 ili 4000, netko je pomiješao jedinice ili stupce, a
    -- brojka bi kroz cijeli lanac prošla bez ijedne greške.
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY z_delta)
    INTO v_median FROM "BuildingHeights";
    IF v_median < 1.0 OR v_median > 100.0 THEN
        RAISE EXCEPTION
            'Medijan visine je % m — to nisu metri. Provjeri stupac z_delta u staging tablici.',
            round(v_median::numeric, 4);
    END IF;

    RAISE NOTICE 'BuildingHeights: % redaka (od % u staging tablici), medijan visine % m.',
        v_rows, v_raw, round(v_median::numeric, 2);
END
$verify$;

COMMIT;

-- ── 5. Poslije uspješnog uvoza ───────────────────────────────────────────────
-- Staging se briše RUČNO, tek kad provjeriš brojke gore. Automatski DROP bi
-- značio da ponovno pokretanje skripte traži ponovni ogr2ogr uvoz.
--
--   DROP TABLE IF EXISTS dgu_buildings_raw;
