-- ═══════════════════════════════════════════════════════════════════════════
-- KONFIGURACIJE KOJE VRAĆAJU CIJELU TABLICU
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija, ne treba COMMIT ni proširenje.
--
-- ZAŠTO SADA
-- ──────────
-- Revizija prisvajanja (5. 9. 2026.) pokazala je da tablica `Culture` ima SEDAM
-- konfiguracija (Id 1–7), sve u kategoriji „Cultural and Historical Sites", i
-- sve prisvajaju ISTIH 12 vrsta. To je točno slučaj opisan u
-- `KONFIGURACIJA-kultura.md`: svih sedam je vraćalo istih 81 redaka, pa je
-- „Koncertna dvorana" imala 81 sadržaj i ocjenu 10,0.
--
-- Uzrok je bio KOD i **popravljen je** — `ConfigurationPointFilter.Apply` sada
-- primjenjuje filtar bez obzira na `OverridesGenericFclasses`. Ali popravak
-- radi samo ako filtar POSTOJI:
--
--     ConfigurationPointFilter.HasTypeFilter(entity):
--         TypeValues nije null
--         I nije prazan
--         I nije samo [null]                    ← „prazno" iz sučelja
--         I TypeColumn nije prazan
--
--     inače → vraća se SVE iz tablice
--
-- Na namjenskoj tablici s jednom konfiguracijom to je bezopasno i namjerno.
-- Na tablici koju dijeli više konfiguracija znači da svaka od njih uvuče SVE
-- retke u svoju kategoriju — pa se isti objekt broji onoliko puta koliko
-- tablica ima konfiguracija.
--
-- ⚠ ZAŠTO OVO NIJE UHVATIO `audit-dvostruko-brojanje.sql`
--    Ondje upit traži `TypeValues IS NOT NULL` s obje strane, pa konfiguracije
--    BEZ filtra ispadaju iz usporedbe. Upravo one koje su najopasnije.
--
-- ⚠ ZAŠTO NE POMAŽE NI UPOZORENJE U LOGU
--    `ConfigController.cs:411` upozorava kad filtar svede rezultat na 0. Kad
--    filtra NEMA, rezultat je maksimalan i ništa se ne javlja.

\pset pager off


-- ═══ 1. DIJELJENE TABLICE BEZ UPOTREBLJIVOG FILTRA ⚠ pravi kvar ════════════
-- Svaki redak ovdje uvlači CIJELU tablicu u svoju kategoriju.

WITH dijeljene AS (
    SELECT "TableName"
    FROM "Configuration"
    GROUP BY "TableName"
    HAVING count(*) > 1
)
SELECT
    c."Id",
    c."TableName",
    COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS natpis,
    cat."Name"          AS kategorija,
    c."TypeColumn"      AS stupac_vrste,
    c."TypeValues"      AS vrste,
    c."IncludeInTotals" AS u_zbrojevima,
    c."ShowToClient"    AS vidljiv,
    (SELECT count(*) FROM "Configuration" x WHERE x."TableName" = c."TableName")
                        AS konfiguracija_nad_tablicom
FROM "Configuration" c
JOIN dijeljene d ON d."TableName" = c."TableName"
LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE
    -- točno `HasTypeFilter(entity) == false`
    c."TypeValues" IS NULL
    OR cardinality(c."TypeValues") = 0
    OR (cardinality(c."TypeValues") = 1 AND c."TypeValues"[1] IS NULL)
    OR c."TypeColumn" IS NULL
    OR btrim(c."TypeColumn") = ''
ORDER BY konfiguracija_nad_tablicom DESC, c."TableName", c."Id";


-- ═══ 2. KONTROLA: TABLICA `Culture` U CIJELOSTI ════════════════════════════
-- Sedam konfiguracija; očekuje se da svaka ima SVOJU vrijednost u `TypeValues`
-- (GALERIJA, KAZALIŠTE, KNJIŽNICA…). Ako su `TypeValues` prazni ili jednaki,
-- popravak koda ne pomaže i brojanje je i dalje sedmerostruko.

SELECT
    c."Id",
    COALESCE(c."UserFriendlyName", c."TableName") AS natpis,
    c."TypeColumn"  AS stupac_vrste,
    c."TypeValues"  AS vrste,
    cardinality(c."TypeValues") AS koliko_vrsta
FROM "Configuration" c
WHERE c."TableName" = 'Culture'
ORDER BY c."Id";


-- ═══ 3. SAŽETAK PO TABLICI ═════════════════════════════════════════════════
-- Koliko konfiguracija dijeli tablicu i koliko ih je bez filtra.
-- Redak gdje je `bez_filtra` > 0 a `konfiguracija` > 1 je kandidat za kvar.

SELECT
    c."TableName",
    count(*)                                        AS konfiguracija,
    count(*) FILTER (
        WHERE c."TypeValues" IS NULL
           OR cardinality(c."TypeValues") = 0
           OR (cardinality(c."TypeValues") = 1 AND c."TypeValues"[1] IS NULL)
           OR c."TypeColumn" IS NULL
           OR btrim(c."TypeColumn") = ''
    )                                               AS bez_filtra
FROM "Configuration" c
GROUP BY c."TableName"
HAVING count(*) > 1
ORDER BY bez_filtra DESC, konfiguracija DESC;
