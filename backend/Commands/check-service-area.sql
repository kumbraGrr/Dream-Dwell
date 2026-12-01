-- Provjera područja usluge kupčeve stranice (Customer:ServiceArea) — SAMO ČITA.
--
-- ZAŠTO
-- ─────
-- Prijedlozi adresa, analiza i odredište putovanja na /analiza odbijaju sve
-- izvan unije poligona iz "Admin_areas" za ključeve u konfiguraciji. Ta
-- geometrija se ne da provjeriti u unit testovima (PostGIS), a pogreška je
-- tiha u oba smjera: bez poligona se SVE blokira, s krivim poligonom kupac iz
-- Samobora dobije „izvan područja".
--
-- Ključevi ispod MORAJU odgovarati appsettings.json → Customer:ServiceArea:AreaKeys.
-- Početne vrijednosti su za Zagreb; drugi grad upisuje svoje ključeve i točke.
--
-- Ne mijenja ništa. Pokreni u pgAdminu nad bazom koju koristi backend
-- (na hostu: localhost, ne host.docker.internal).

SET search_path TO public;

-- 1. Postoje li poligoni za konfigurirane ključeve? Očekivano: DVA retka, valid = true.
SELECT a.area_key,
       ST_SRID(a.geom::geometry)                               AS srid,
       ST_IsValid(a.geom::geometry)                            AS valid,
       round((ST_Area(a.geom::geometry) / 1e6)::numeric, 1)    AS km2
FROM public."Admin_areas" a
WHERE a.area_key IN ('city_zagreb', 'county_zagrebacka')
ORDER BY a.area_key;

-- 2. Omeđujući pravokutnik u WGS84 — ono što ide Nominatimu kao viewbox.
--    Za Zagreb + županiju očekivano otprilike: west 15.3, south 45.5, east 16.6, north 46.1.
SELECT ST_XMin(e) AS west, ST_YMin(e) AS south, ST_XMax(e) AS east, ST_YMax(e) AS north
FROM (
    SELECT ST_Extent(ST_Transform(a.geom::geometry, 4326)) AS e
    FROM public."Admin_areas" a
    WHERE a.area_key IN ('city_zagreb', 'county_zagrebacka')
) x;

-- 3. Poznate točke: očekivano pokraj stvarnog. Svaki redak s ok = false je kvar.
WITH tocke(naziv, lat, lon, ocekivano) AS (
    VALUES
        ('Ilica 10, Zagreb',                 45.81313, 15.97188, true),
        ('Samobor, centar',                  45.80250, 15.71000, true),
        ('Velika Gorica, centar',            45.71250, 16.07560, true),
        ('Zaprešić, centar',                 45.85720, 15.80780, true),
        ('Krapina (Krapinsko-zagorska)',     46.16080, 15.87890, false),
        ('Karlovac (Karlovačka)',            45.48720, 15.54780, false),
        ('Sisak (Sisačko-moslavačka)',       45.46610, 16.37820, false)
)
SELECT t.naziv,
       t.ocekivano,
       s.stvarno,
       (t.ocekivano = s.stvarno) AS ok
FROM tocke t
CROSS JOIN LATERAL (
    SELECT EXISTS (
        SELECT 1
        FROM public."Admin_areas" a
        WHERE a.area_key IN ('city_zagreb', 'county_zagrebacka')
          AND ST_Intersects(
                a.geom::geometry,
                ST_Transform(ST_SetSRID(ST_MakePoint(t.lon, t.lat), 4326), ST_SRID(a.geom::geometry)))
    ) AS stvarno
) s
ORDER BY t.ocekivano DESC, t.naziv;
