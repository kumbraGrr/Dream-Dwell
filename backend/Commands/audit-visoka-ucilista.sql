-- ═══════════════════════════════════════════════════════════════════════════
-- ZAŠTO SE FAKULTETI NE VIDE — LANAC OD PODATKA DO IZVJEŠTAJA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija, ne treba COMMIT ni proširenje.
--
-- Lanac ima pet karika i puca uvijek u točno jednoj. Upiti su poredani tim
-- redom — prvi koji vrati loš odgovor je uzrok, ostale ne treba ni gledati.
--
--   1. IMA LI IH U PODACIMA          → `POI_fresh`.fclass
--   2. POSTOJI LI SLOJ KOJI IH VUČE  → `Configuration`.TypeValues
--   3. BRIŠE LI IH NETKO USPUT       → `OverridesGenericFclasses`
--   4. JESU LI BLIZU ADRESE          → 15-minutna pješačka izokrona
--   5. je li backend restartan i frontend rebuildan → v. skill `verify-deploy`
--
-- ⚠ ZAMIJENI KOORDINATE u upitu 4 koordinatama adrese koju gledaš u Wordu.
-- ═══════════════════════════════════════════════════════════════════════════

\pset pager off


-- ═══ 1. IMA LI `POI_fresh` UOPĆE VISOKA UČILIŠTA ═══════════════════════════
--
-- Ovo je jedino pitanje koje konfiguracija ne može riješiti. Ako je odgovor
-- prazan, nijedan SQL nad `Configuration` neće pomoći — treba ponovno pokrenuti
-- `backend/Scripts/downloaderOsm/poi_pipeline.py`.
--
-- Cjevovod ih PREPOZNAJE: `OSM_TAG_FILTERS` vuče cijeli ključ `amenity` (dakle
-- i `amenity=university` i `amenity=college`) plus `building=university`, a
-- `FCLASS_BLACKLIST` ih ne izbacuje. Ako ih ovdje nema, tablica je starija od
-- te verzije cjevovoda ili pokriva manje područje.

SELECT fclass, count(*) AS koliko, min(name) AS primjer_naziva
FROM public."POI_fresh"
WHERE lower(fclass) IN ('university', 'college')
GROUP BY fclass
ORDER BY koliko DESC;


-- ═══ 1b. AKO JE 1. PRAZAN: POD KOJIM SU IMENOM ONDA? ═══════════════════════
--
-- Fakultet u podacima gotovo sigurno POSTOJI — pitanje je samo pod kojom
-- vrstom. Ako se ovdje pojavi „Fakultet strojarstva i brodogradnje" s
-- `fclass = 'school'` ili `'building'`, onda vrsta u `TypeValues` nije kriva
-- nego NEPOTPUNA, i popravak je u ovom popisu, ne u cjevovodu.

SELECT fclass, count(*) AS koliko, min(name) AS primjer_naziva
FROM public."POI_fresh"
WHERE name IS NOT NULL
  AND (
       name ILIKE '%fakultet%'
    OR name ILIKE '%sveučiliš%' OR name ILIKE '%sveucilis%'
    OR name ILIKE '%veleučiliš%' OR name ILIKE '%veleucilis%'
    OR name ILIKE '%univerz%'   OR name ILIKE '%universit%'
    OR name ILIKE '%akademij%'  OR name ILIKE '%visoka škola%'
  )
GROUP BY fclass
ORDER BY koliko DESC;


-- ═══ 1c. CIJELI OBRAZOVNI RJEČNIK U TABLICI ════════════════════════════════
-- Kontrolni pogled: koje sve obrazovne vrste tablica uopće poznaje. Po njemu
-- se vidi je li `university` jedina koja nedostaje ili je cijela obrazovna
-- grana tanka.

SELECT fclass, count(*) AS koliko
FROM public."POI_fresh"
WHERE lower(fclass) ~ '(school|universit|college|kindergar|educat|librar|academ)'
GROUP BY fclass
ORDER BY koliko DESC;


-- ═══ 2. POSTOJI LI KONFIGURACIJA KOJA IH VUČE ══════════════════════════════
--
-- Očekuje se JEDAN redak: `POI_fresh`, GeomType `Point`, vrste
-- {university,college}, vidljiv. Ako je prazno — `add-config-visoka-ucilista.sql`
-- nije pokrenut ili je pao.
--
-- ⚠ `GeomType` mora biti točno `Point`. `ConfigurationRepository.GetAllTypedPoints`
--    filtrira `x.GeomType == "Point"`, a usporedba je osjetljiva na velika i
--    mala slova — `point` ili `POINT` znači da sloj `get-points` nikad ne vidi.

SELECT
    c."Id",
    c."TableName",
    COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS sloj,
    cat."Name"            AS kategorija,
    cat."SemanticTags"    AS oznake_kategorije,
    c."GeomType"          AS geom_tip,
    c."TypeColumn"        AS stupac_vrste,
    c."TypeValues"        AS vrste,
    c."ColumnNames"       AS stupci,
    c."ShowToClient"      AS vidljiv,
    c."IncludeInTotals"   AS u_zbroju,
    c."IsInformationOnly" AS samo_informativno
FROM public."Configuration" c
LEFT JOIN public."Categories" cat ON cat."Id" = c."CategoryId"
WHERE c."TypeValues" IS NOT NULL
  AND c."TypeValues"::text[] && ARRAY['university', 'college']::text[]
ORDER BY c."Id";


-- ═══ 3. BRIŠE LI IH JOŠ NETKO USPUT ════════════════════════════════════════
--
-- Mora biti PRAZNO (osim samog sloja iz upita 2, koji smije prisvajati sebe).
-- `ConfigurationPointFilter.SuppressClaimed` uspoređuje samo `p.Type` s
-- popisom prisvojenih vrsta i TABLICU NE GLEDA — pa jedna konfiguracija koja
-- prisvaja `university` briše fakultete iz SVIH tablica, u svim kategorijama,
-- i to bez ijednog traga u odgovoru.
--
-- Vrijedi i za UGAŠENE konfiguracije: `allEntities` su svi redci, bez filtra
-- na `ShowToClient`. Gašenje sloja ne poništava njegovo prisvajanje.

SELECT
    c."Id",
    c."TableName",
    COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS sloj,
    c."OverridesGenericFclasses" AS prisvaja,
    c."ShowToClient"             AS vidljiv
FROM public."Configuration" c
LEFT JOIN public."Categories" cat ON cat."Id" = c."CategoryId"
WHERE c."OverridesGenericFclasses" IS NOT NULL
  AND c."OverridesGenericFclasses"::text[] && ARRAY['university', 'college']::text[]
ORDER BY c."Id";


-- ═══ 4. JESU LI BLIZU ADRESE ═══════════════════════════════════════════════
--
-- ⚠ ZAMIJENI KOORDINATE svojom adresom (WGS84, lat pa lon).
--
-- `get-points` ne dohvaća krug nego 15-MINUTNU PJEŠAČKU IZOKRONU. Gruba mjera:
-- sve preko ~1,2 km zračno gotovo sigurno je izvan nje, pa ni novi stupac
-- „Najbliža ... (izvan zone)" neće imati što pokazati.
--
-- Geometrija `POI_fresh` je u HTRS96 / EPSG:3765 (v. `BuildTypedQuery`), zato
-- `ST_Transform` na 3765 pa `ST_Distance` u metrima.

WITH tocka AS (
    SELECT 45.8150::float8 AS lat,   -- ← ZAMIJENI
           15.9319::float8 AS lon    -- ← ZAMIJENI
),
ishodiste AS (
    SELECT ST_Transform(ST_SetSRID(ST_MakePoint(lon, lat), 4326), 3765) AS geom
    FROM tocka
)
SELECT
    p.fclass,
    p.name,
    round(ST_Distance(ST_SetSRID(p.geom, 3765), i.geom)::numeric) AS udaljenost_m
FROM public."POI_fresh" p
CROSS JOIN ishodiste i
WHERE lower(p.fclass) IN ('university', 'college')
ORDER BY udaljenost_m
LIMIT 10;


-- ═══════════════════════════════════════════════════════════════════════════
-- AKO SVA ČETIRI UPITA IZGLEDAJU DOBRO
-- ═══════════════════════════════════════════════════════════════════════════
-- Onda baza nije kriva i preostaje peta karika:
--
--   • BACKEND — `ConfigurationRepository.GetAllTypedPoints` čita bazu pri
--     svakom zahtjevu i NEMA predmemoriju, pa restart načelno nije nužan.
--     Ali ako se u međuvremenu mijenjao kod, slika u containeru je stara.
--
--   • FRONTEND — stupac „Najbliža ... (izvan zone)" i razvrstavanje po
--     razinama žive u pregledniku. Bez rebuilda vrijedi stari paket.
--
--   • VEĆ PODIJELJENI LINKOVI su zamrznute snimke i NE MIJENJAJU SE.
--     Treba generirati novi izvještaj.
--
-- Postupak je u skillu `verify-deploy`.
-- ═══════════════════════════════════════════════════════════════════════════
