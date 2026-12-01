-- ═══════════════════════════════════════════════════════════════════════════
-- DVA SLOJA POD ISTIM NATPISOM — I JEDAN NATPIS ZA DVIJE KATEGORIJE
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija, ne treba COMMIT, ne treba nijedno proširenje.
--
-- ZAŠTO OVAJ UPIT POSTOJI
-- ───────────────────────
-- Popis slojeva na kupčevoj karti (`ReadOnlyMap.js`, `legend`) sažima natpise
-- ovako:
--
--     const label = g?.userFriendlyName || g?.categoryName || g?.tableName;
--     if (!label || count === 0 || seen.has(label)) return;
--
-- Dakle **druga konfiguracija s istim natpisom se iz popisa TIHO izbaci**. Ali
-- se njezine točke i dalje CRTAJU (`poiFeatures` ne sažima ništa), a prekidač i
-- boja vežu se uz `categoryId`, ne uz natpis.
--
-- Tri različita ključa za istu stvar — natpis u popisu, `categoryId` u
-- prekidaču i grupa pri crtanju — daju tri različita kvara, ovisno o tome KAKO
-- se konfiguracije preklapaju:
--
--   A) ISTI natpis, RAZLIČITA kategorija  → jedan redak u popisu, DVIJE boje na
--      karti, a prekidač gasi samo jednu. Druga hrpa točaka ostane u boji koju
--      legenda ne objašnjava. NAJGORE.
--   B) ISTI natpis, ISTA kategorija       → brojka desno pokazuje samo točke
--      PRVE konfiguracije, a nacrtane su obje. Popis podbrojava.
--   C) RAZLIČIT natpis, ISTA kategorija   → dva retka, ali jedan klik ugasi oba
--      (prekidač je po `categoryId`). Korisnik ugasi jedno, nestane dvoje.
--
-- Zatečeno na produkciji (5. 9. 2026.) potvrđeno je barem A i B: „Javni
-- sadržaji" postoji pod DVIJE kategorije, a „Bankomat ili banka", „Pošte" i
-- „Restorani i kafići" po dvaput.
--
-- ⚠ Dvije konfiguracije nad istom tablicom NISU same po sebi kvar — to je
--    namjerna arhitektura (jedna generička OSM tablica, svaka kategorija iz nje
--    filtrira svoje retke; v. `audit-shared-tables.sql`). Kvar je samo to što
--    ih PRIKAZ sažima po jednom ključu, a crta po drugom.

\pset pager off


-- ═══ A. ISTI NATPIS, RAZLIČITE KATEGORIJE ══════════════════════════════════
-- Najteži slučaj: jedan redak u popisu, dvije boje na karti, prekidač gasi
-- polovicu. Ako ovdje ima redaka, popravak prikaza nije kozmetički.

SELECT
    natpis,
    count(*)                              AS broj_konfiguracija,
    count(DISTINCT "CategoryId")          AS broj_kategorija,
    array_agg(DISTINCT kategorija)        AS kategorije,
    array_agg("TableName" ORDER BY "TableName") AS tablice
FROM (
    SELECT
        COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS natpis,
        cat."Name"    AS kategorija,
        c."CategoryId",
        c."TableName"
    FROM "Configuration" c
    LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
    WHERE c."ShowToClient" IS DISTINCT FROM false
) t
GROUP BY natpis
HAVING count(DISTINCT "CategoryId") > 1
ORDER BY natpis;


-- ═══ B. ISTI NATPIS, ISTA KATEGORIJA ═══════════════════════════════════════
-- Blaži slučaj: boja i prekidač su ispravni, ali brojka desno u popisu broji
-- samo prvu konfiguraciju. Kupac vidi „12", a nacrtano je 20 točaka.

SELECT
    natpis,
    kategorija,
    count(*)                                    AS broj_konfiguracija,
    array_agg("TableName" ORDER BY "TableName")  AS tablice
FROM (
    SELECT
        COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS natpis,
        cat."Name"    AS kategorija,
        c."CategoryId",
        c."TableName"
    FROM "Configuration" c
    LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
    WHERE c."ShowToClient" IS DISTINCT FROM false
) t
GROUP BY natpis, kategorija, "CategoryId"
HAVING count(*) > 1
ORDER BY natpis;


-- ═══ C. RAZLIČITI NATPISI POD ISTOM KATEGORIJOM ════════════════════════════
-- Dva (ili više) retka u popisu koje jedan klik gasi zajedno, jer je prekidač
-- po `categoryId`. Ovo je NAJČEŠĆE I NORMALNO (npr. osam kulturnih slojeva pod
-- „Cultural and Historical Sites") — nije popis kvarova nego mjera koliko
-- prekidač po kategoriji zapravo obuhvaća.
--
-- Čita se ovako: kategorija s brojem 8 znači da jedan klik u popisu gasi osam
-- redaka. Ako je to neželjeno, prekidač treba ići po KONFIGURACIJI, ne po
-- kategoriji — v. ZADATAK 7 u `ZADACI-karta-ux.md`.

SELECT
    kategorija,
    count(*)                               AS broj_redaka_u_popisu,
    array_agg(natpis ORDER BY natpis)      AS natpisi
FROM (
    SELECT DISTINCT
        cat."Name" AS kategorija,
        c."CategoryId",
        COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS natpis
    FROM "Configuration" c
    LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
    WHERE c."ShowToClient" IS DISTINCT FROM false
      AND c."CategoryId" IS NOT NULL
) t
GROUP BY kategorija, "CategoryId"
HAVING count(*) > 1
ORDER BY count(*) DESC, kategorija;
