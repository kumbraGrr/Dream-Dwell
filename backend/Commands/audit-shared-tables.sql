-- ═══════════════════════════════════════════════════════════════════════════
-- ZAJEDNIČKE TABLICE — gdje se isti objekt DOISTA broji dvaput
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ISPRAVAK MOJE RANIJE TVRDNJE
-- ────────────────────────────
-- U `restructure-categories.sql`, korak 0, napisao sam da je tablica koju
-- čita više kategorija znak dvostrukog brojanja. **Netočno.**
--
-- Tvoj ispis pokazuje `POI_fresh` sa 16 konfiguracija u 15 kategorija. To je
-- NORMALNA i namjerna arhitektura: jedna generička OSM tablica, a svaka
-- kategorija iz nje filtrira svoje retke po `TypeColumn` / `TypeValues`.
-- Dijeljenje tablice samo po sebi nije kvar.
--
-- ŠTO JEST RIZIK
-- ──────────────
-- Točno ono što smo već jednom uhvatili u produkciji: konfiguracija BEZ
-- upotrebljivog filtra vraća CIJELU tablicu. Na namjenskoj tablici s jednom
-- konfiguracijom to je bezopasno. Na `POI_fresh` sa 15 kategorija to znači da
-- jedna takva konfiguracija uvuče sve tuđe točke u svoju kategoriju.
--
-- Pravilo je u `Core/Configuration/ConfigurationPointFilter.HasTypeFilter`:
--
--     TypeValues neprazan  I  nije samo [null]  I  TypeColumn nije prazan
--     → inače: vrati SVE retke tablice
--
-- Ovaj upit traži tri stvari, po ozbiljnosti:
--   1. konfiguracije bez filtra na dijeljenoj tablici     ← pravi kvar
--   2. dvije konfiguracije koje polažu pravo na istu vrstu ← dvostruko brojanje
--   3. pregled tko sve dijeli koju tablicu                 ← kontekst
--
-- SAMO ČITA.

\pset pager off


-- ═══ 1. KONFIGURACIJE BEZ FILTRA NA DIJELJENOJ TABLICI ═════════════════════
-- Svaka ovdje vraća CIJELU tablicu u svoju kategoriju.
-- Ovo je isti kvar zbog kojeg je „Koncertna dvorana" imala 81 sadržaj i
-- ocjenu 10,0 (v. KONFIGURACIJA-kultura.md).
\echo '═══ 1. BEZ FILTRA na tablici koju dijeli više kategorija ═══'

WITH dijeljene AS (
    SELECT "TableName"
    FROM "Configuration"
    WHERE "TableName" IS NOT NULL AND btrim("TableName") <> ''
    GROUP BY "TableName"
    HAVING count(DISTINCT "CategoryId") > 1
),
bez_filtra AS (
    SELECT c."Id", c."TableName", c."UserFriendlyName", c."CategoryId",
           c."TypeColumn", c."TypeValues", c."IsInformationOnly", c."IncludeInTotals"
    FROM "Configuration" c
    JOIN dijeljene d ON d."TableName" = c."TableName"
    WHERE  c."TypeValues" IS NULL
        OR coalesce(array_length(c."TypeValues", 1), 0) = 0
        OR (array_length(c."TypeValues", 1) = 1 AND c."TypeValues"[1] IS NULL)
        OR c."TypeColumn" IS NULL
        OR btrim(c."TypeColumn") = ''
)
SELECT b."Id"                         AS "konfiguracija Id",
       b."TableName"                  AS tablica,
       b."UserFriendlyName"           AS sloj,
       cat."UserFriendlyName"         AS kategorija,
       coalesce(b."TypeColumn", '∅')  AS "TypeColumn",
       coalesce(array_length(b."TypeValues", 1), 0) AS "br. vrijednosti",
       CASE WHEN b."IsInformationOnly" THEN 'informativno — ne ulazi u ocjenu'
            WHEN NOT b."IncludeInTotals" THEN 'ne ulazi u zbrojeve'
            ELSE '⚠ ULAZI U OCJENU S CIJELOM TABLICOM' END AS posljedica
FROM bez_filtra b
LEFT JOIN "Categories" cat ON cat."Id" = b."CategoryId"
ORDER BY (b."IsInformationOnly" OR NOT b."IncludeInTotals"), b."TableName", sloj;

\echo ''
\echo 'Prazno = svaka konfiguracija na dijeljenoj tablici ima svoj filtar. Dobro.'
\echo 'Redak s „ULAZI U OCJENU" = ta kategorija upija cijelu tablicu.'
\echo ''


-- ═══ 2. DVIJE KONFIGURACIJE POLAŽU PRAVO NA ISTU VRSTU ═════════════════════
-- Ovdje se isti fizički objekt boduje u dvije kategorije, sa obje težine.
-- To je dvostruko brojanje u pravom smislu.
--
-- Usporedba je neosjetljiva na velika/mala slova, kao i u kodu
-- (`string.Equals(..., OrdinalIgnoreCase)`).
\echo '═══ 2. Ista vrsta (fclass) u dvije kategorije ═══'

WITH razlozene AS (
    SELECT c."Id", c."TableName", c."CategoryId", c."UserFriendlyName" AS sloj,
           lower(btrim(v)) AS vrsta
    FROM "Configuration" c,
         LATERAL unnest(coalesce(c."TypeValues", ARRAY[]::text[])) AS v
    WHERE c."TableName" IS NOT NULL
      AND v IS NOT NULL AND btrim(v) <> ''
      AND NOT c."IsInformationOnly"
)
SELECT r."TableName"                              AS tablica,
       r.vrsta                                    AS "vrsta (fclass)",
       count(DISTINCT r."CategoryId")             AS "u koliko kategorija",
       array_agg(DISTINCT cat."UserFriendlyName") AS kategorije,
       array_agg(DISTINCT r.sloj)                 AS slojevi
FROM razlozene r
LEFT JOIN "Categories" cat ON cat."Id" = r."CategoryId"
GROUP BY r."TableName", r.vrsta
HAVING count(DISTINCT r."CategoryId") > 1
ORDER BY count(DISTINCT r."CategoryId") DESC, r."TableName", r.vrsta;

\echo ''
\echo 'Prazno = nijedna vrsta ne pripada dvjema kategorijama. Dobro.'
\echo 'Ima redaka = isti objekt ulazi u ocjenu dvaput, s obje težine.'
\echo ''


-- ═══ 3. TKO DIJELI KOJU TABLICU — pregled ══════════════════════════════════
-- Kontekst, ne kvar. Koristi kad odlučuješ o spajanju kategorija.
\echo '═══ 3. Pregled dijeljenih tablica ═══'

SELECT c."TableName"                                     AS tablica,
       count(*)                                          AS konfiguracija,
       count(DISTINCT c."CategoryId")                    AS kategorija,
       count(*) FILTER (WHERE c."IsInformationOnly")     AS "informativnih",
       count(*) FILTER (WHERE NOT c."IncludeInTotals")   AS "izvan zbrojeva",
       sum(coalesce(array_length(c."TypeValues", 1), 0)) AS "ukupno vrsta"
FROM "Configuration" c
WHERE c."TableName" IS NOT NULL AND btrim(c."TableName") <> ''
GROUP BY c."TableName"
HAVING count(DISTINCT c."CategoryId") > 1
ORDER BY count(DISTINCT c."CategoryId") DESC;


-- ═══ 4. `OverridesGenericFclasses` — tko koga potiskuje ════════════════════
-- Namjenska konfiguracija može proglasiti da je ona mjerodavna za neke vrste,
-- pa se ti retci izbacuju iz generičkih tablica
-- (`ConfigurationPointFilter.SuppressClaimed`). Uz 15 kategorija na jednoj
-- tablici to je jedina obrana od dvostrukog prikaza — vrijedi znati tko je
-- koristi.
\echo ''
\echo '═══ 4. Konfiguracije koje polažu pravo na vrste u tuđim tablicama ═══'

SELECT c."Id", c."TableName" AS tablica, c."UserFriendlyName" AS sloj,
       cat."UserFriendlyName" AS kategorija,
       c."OverridesGenericFclasses" AS "polaže pravo na"
FROM "Configuration" c
LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE coalesce(array_length(c."OverridesGenericFclasses", 1), 0) > 0
ORDER BY c."TableName", sloj;
