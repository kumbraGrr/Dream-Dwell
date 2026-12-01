-- ═══════════════════════════════════════════════════════════════════════════
-- BROJI LI SE ISTI OBJEKT DVAPUT U ISTOJ KATEGORIJI
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija, ne treba COMMIT ni proširenje.
--
-- ZAŠTO OVAJ UPIT POSTOJI
-- ───────────────────────
-- Revizija natpisa (5. 9. 2026.) pokazala je da „Javni sadržaji" postoji dvaput
-- nad `POI_fresh`, u dvije kategorije, s različitim `TypeValues`:
--
--   Id 100  Community & Social Services  {community_center, community_centre,
--                                          food_bank, shelter, social_services,
--                                          ngo, association}
--   Id  98  Public Services              {post_office}
--
-- Ta dva se NE preklapaju, pa ondje dvostrukog brojanja nema. ALI: pod
-- „Public Services" postoji i zaseban sloj **„Pošte"** (dvije konfiguracije,
-- `POI_fresh` + `POI_polygon`). Ako i on vuče `post_office` iz `POI_fresh`,
-- onda ista pošta ulazi u istu kategoriju DVAPUT — jednom kao „Javni sadržaji",
-- jednom kao „Pošte".
--
-- To nije kozmetika: broj sadržaja ulazi u ocjenu (`CountWeight`,
-- `CountSaturationK`), pa dvostruko brojanje diže ocjenu kategorije bez ijednog
-- novog objekta na terenu.
--
-- ⚠ ŠTO OVAJ UPIT NE MOŽE VIDJETI
-- `ConfigurationPointFilter.SuppressClaimed` na serveru zna izbaciti retke koje
-- je „prisvojila" specifičnija konfiguracija — ali samo kad ta konfiguracija
-- ima `OverridesGenericFclasses`. Zato je taj stupac u izlazu: gdje je prazan,
-- suzbijanja NEMA i preklapanje je stvarno.

\pset pager off


-- ═══ 1. PREKLAPANJE `TypeValues` UNUTAR ISTE KATEGORIJE I ISTE TABLICE ═════
-- Ovo je najizravniji oblik dvostrukog brojanja: dvije konfiguracije nad istom
-- tablicom, u istoj kategoriji, koje vuku barem jednu istu vrstu.

SELECT
    cat."Name"                          AS kategorija,
    a."TableName",
    a."Id"                              AS id_a,
    COALESCE(a."UserFriendlyName", '(bez natpisa)') AS natpis_a,
    b."Id"                              AS id_b,
    COALESCE(b."UserFriendlyName", '(bez natpisa)') AS natpis_b,
    -- Presjek: točno one vrste koje obje polažu pravo na sebe.
    ARRAY(SELECT unnest(a."TypeValues"::text[])
          INTERSECT
          SELECT unnest(b."TypeValues"::text[]))  AS preklapaju_se,
    a."OverridesGenericFclasses"        AS a_mjerodavna,
    b."OverridesGenericFclasses"        AS b_mjerodavna
FROM "Configuration" a
JOIN "Configuration" b
  ON a."CategoryId" = b."CategoryId"
 AND a."TableName"  = b."TableName"
 AND a."Id" < b."Id"                       -- svaki par jednom
LEFT JOIN "Categories" cat ON cat."Id" = a."CategoryId"
WHERE a."TypeValues" IS NOT NULL
  AND b."TypeValues" IS NOT NULL
  AND a."TypeValues"::text[] && b."TypeValues"::text[]   -- imaju zajednički element
  AND a."IncludeInTotals" IS DISTINCT FROM false
  AND b."IncludeInTotals" IS DISTINCT FROM false
ORDER BY kategorija, a."TableName";


-- ═══ 2. ISTO, ALI PREKO RAZLIČITIH TABLICA ISTE KATEGORIJE ═════════════════
-- `POI_fresh` (čvorovi) i `POI_polygon` (tlocrti) namjerno nose isti sadržaj u
-- dva oblika. Isti dućan je ondje često i čvor i zgrada.
--
-- ⚠ OVO NIJE NUŽNO KVAR — ali jest pitanje na koje treba svjestan odgovor:
--    želimo li isti supermarket brojati jednom ili dvaput. Danas ulazi dvaput.

SELECT
    cat."Name"          AS kategorija,
    a."TableName"       AS tablica_a,
    b."TableName"       AS tablica_b,
    a."Id"              AS id_a,
    COALESCE(a."UserFriendlyName", '(bez natpisa)') AS natpis_a,
    b."Id"              AS id_b,
    COALESCE(b."UserFriendlyName", '(bez natpisa)') AS natpis_b,
    cardinality(ARRAY(SELECT unnest(a."TypeValues"::text[])
                      INTERSECT
                      SELECT unnest(b."TypeValues"::text[]))) AS koliko_vrsta_dijele
FROM "Configuration" a
JOIN "Configuration" b
  ON a."CategoryId" = b."CategoryId"
 AND a."TableName" <> b."TableName"
 AND a."Id" < b."Id"
LEFT JOIN "Categories" cat ON cat."Id" = a."CategoryId"
WHERE a."TypeValues" IS NOT NULL
  AND b."TypeValues" IS NOT NULL
  AND a."TypeValues"::text[] && b."TypeValues"::text[]
  AND a."IncludeInTotals" IS DISTINCT FROM false
  AND b."IncludeInTotals" IS DISTINCT FROM false
ORDER BY koliko_vrsta_dijele DESC, kategorija;


-- ═══ 3. ŠTO SVE VUČE `post_office` ════════════════════════════════════════
-- Konkretno pitanje iz kojeg je upit i nastao. Ako ovdje ima više od jednog
-- retka u istoj kategoriji, pošta se broji višestruko.

SELECT
    c."Id",
    c."TableName",
    COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS natpis,
    cat."Name"          AS kategorija,
    c."IncludeInTotals" AS includeintotals,
    c."ShowToClient"    AS showtoclient
FROM "Configuration" c
LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE c."TypeValues"::text[] && ARRAY['post_office']::text[]
ORDER BY cat."Name", c."Id";
