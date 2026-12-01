-- ═══════════════════════════════════════════════════════════════════════════
-- RADNI UPIT ZA KONFIGURACIJSKU SESIJU (buka, „Javni sadržaji", „Dućani")
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija, ne treba COMMIT ni proširenje.
--
-- Ovo NIJE revizija nego tri konkretna pitanja na koja treba odgovor prije nego
-- se u Manageru išta promijeni. Svako pitanje je zasebna tablica u izlazu.
--
-- Pošalji izlaz sva tri upita natrag — po njima se donose odluke, a svaka od
-- njih je jedan redak u Manageru, ne izmjena koda.

\pset pager off


-- ═══ 1. BUKA — zašto jedna sekcija tvrdi „registrirano", a druga „nema podataka"
--
-- Dva sloja nose isti natpis „Traffic noise":
--   • Increased_noise_levels               → hrani OCJENU (negativna kategorija)
--   • podrucje_ugrozeno_bukom_poligoni     → hrani PRIPADNOST ZONI
--
-- Sekcija „Teritorijalna pripadnost i rizici" gradi redak „Područje ugroženo
-- bukom" u `buildZoneChecks` (`buildShareReportSnapshot.js:273`), i ondje stoji:
--
--     const polys = (configPolygons || []).filter((p) => p.includeInTotals !== false);
--     ... ako nema poklapanja → status 'Nema podataka'
--
-- Pattern je `ugrozeno_bukom` i naziv tablice ga SADRŽI — provjereno. Dakle
-- poklapanje po imenu nije uzrok. Ostaju dva:
--
--   (a) `IncludeInTotals = false` na poligonskom sloju → filtar ga izbaci PRIJE
--       provjere, i redak ispadne „Nema podataka" iako sloj postoji. ⚠ Ovo bi
--       bio čisto konfiguracijski uzrok.
--   (b) sloj postoji i uključen je, ali oko te adrese nema nijednog poligona
--       unutar 15-minutne izokrone → „Nema podataka" je tada TOČNO, a problem
--       je samo što dva sloja nose isto ime pa se čita kao proturječje.
--
-- Stupac `includeintotals` u odgovoru razdvaja (a) od (b).

SELECT
    c."TableName",
    c."UserFriendlyName"                AS natpis,
    cat."Name"                          AS kategorija,
    c."IncludeInTotals"                 AS includeintotals,   -- ⚠ ključno za (a)
    c."ShowToClient"                    AS showtoclient,
    c."IsInformationOnly"               AS informativno,
    c."OnlyCountWhenContainsLocation"   AS samo_ako_sadrzi,
    c."GeomType"                        AS geom,
    cat."IsNegative"                    AS kategorija_je_rizik,
    cat."NegativeImpactMaxDistanceKm"   AS rizik_do_km,
    cat."SemanticTags"                  AS oznake
FROM "Configuration" c
LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE lower(c."TableName") LIKE '%buk%'
   OR lower(c."TableName") LIKE '%noise%'
   OR lower(COALESCE(c."UserFriendlyName", '')) LIKE '%buk%'
   OR lower(COALESCE(c."UserFriendlyName", '')) LIKE '%noise%'
ORDER BY c."TableName";


-- ═══ 2. „JAVNI SADRŽAJI" — ista tablica, dvije kategorije
--
-- Revizija je pokazala dvije konfiguracije nad `POI_fresh` s istim natpisom, u
-- kategorijama „Community & Social Services" i „Public Services". Na karti to
-- daje jedan redak u legendi, DVIJE boje i prekidač koji gasi pola točaka.
--
-- Odluka ovisi o `TypeValues`:
--   • filtriraju RAZLIČITE vrste → dva različita sadržaja, treba im dva imena;
--   • filtriraju ISTO (ili se preklapaju) → jedna je suvišna, ugasi je.
--
-- ⚠ Gledaj i preklapanje: ako obje vuku iste `TypeValues`, isti objekt se
--    vjerojatno broji DVAPUT u ocjeni, a to je teže od boje na karti.

SELECT
    c."Id",
    c."TableName",
    c."UserFriendlyName"    AS natpis,
    cat."Name"              AS kategorija,
    c."TypeColumn"          AS stupac_vrste,
    c."TypeValues"          AS vrste,
    c."IncludeInTotals"     AS includeintotals,
    c."ShowToClient"        AS showtoclient
FROM "Configuration" c
LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE COALESCE(c."UserFriendlyName", cat."Name", c."TableName") = 'Javni sadržaji'
ORDER BY cat."Name", c."Id";


-- ═══ 3. „DUĆANI…" — dva gotovo ista natpisa pod istom kategorijom
--
-- „Dućani i komercijalne građevine" i „Dućani i komercijalni sadržaji" stoje
-- pod „Shops and Commercial Buildings". Vjerojatno ostatak, ne namjera — ali
-- ako filtriraju različite vrste, onda su namjera i samo su loše imenovani.

SELECT
    c."Id",
    c."TableName",
    c."UserFriendlyName"    AS natpis,
    cat."Name"              AS kategorija,
    c."TypeColumn"          AS stupac_vrste,
    c."TypeValues"          AS vrste,
    c."IncludeInTotals"     AS includeintotals,
    c."ShowToClient"        AS showtoclient
FROM "Configuration" c
LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE COALESCE(c."UserFriendlyName", cat."Name", c."TableName")
      IN ('Dućani i komercijalne građevine', 'Dućani i komercijalni sadržaji')
ORDER BY c."Id";
