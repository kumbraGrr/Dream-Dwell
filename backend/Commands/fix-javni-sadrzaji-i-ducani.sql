-- ═══════════════════════════════════════════════════════════════════════════
-- DVOSTRUKO BROJANJE POŠTA + ZAMIJENJENA IMENA DUĆANA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ OVO MIJENJA BAZU. Idempotentno je (može se pokrenuti više puta).
--    Pokreće se RUČNO; aplikacija se ne migrira sama.
--
-- Nalazi iz `audit-dvostruko-brojanje.sql`, pokrenutog na produkciji 5. 9. 2026.

BEGIN;


-- ═══ 1. POŠTA SE BROJI DVAPUT U ISTOJ KATEGORIJI ⚠ jedini nalaz koji mijenja
--        OCJENU, a ne samo prikaz
--
-- Izlaz upita 1:
--
--   kategorija       tablica     id_a  natpis_a  id_b  natpis_b          preklapanje
--   Public Services  POI_fresh   42    Pošte     98    Javni sadržaji    {post_office}
--
-- Dvije konfiguracije nad ISTOM tablicom, u ISTOJ kategoriji, obje vuku
-- `post_office`. Stupci `a_mjerodavna` / `b_mjerodavna` su PRAZNI, dakle
-- nijedna nema `OverridesGenericFclasses` i `ConfigurationPointFilter.
-- SuppressClaimed` ne suzbija ništa. Ista pošta ulazi u kategoriju DVAPUT.
--
-- To nije kozmetika: broj sadržaja hrani ocjenu (`CountWeight`,
-- `CountSaturationK`), pa „Public Services" dobiva bolju ocjenu nego što joj
-- terenski pripada — bez ijedne nove pošte na terenu.
--
-- ZAŠTO SE GASI BAŠ Id 98
-- ───────────────────────
-- `TypeValues` konfiguracije 98 je TOČNO `{post_office}` — dakle ne nosi ništa
-- što Id 42 („Pošte", ista tablica, ista kategorija) već ne pokriva. Gašenjem
-- se ne gubi nijedan sadržaj.
--
-- ⚠ NE PRAZNI `TypeValues` UMJESTO OVOGA. `ConfigurationPointFilter.
--    HasTypeFilter` prazan popis čita kao „nema filtra" i konfiguracija tada
--    vraća CIJELU tablicu `POI_fresh` u kategoriju — isti kvar koji je jednom
--    dao „Koncertnoj dvorani" 81 sadržaj i ocjenu 10,0
--    (v. `KONFIGURACIJA-kultura.md`).
--
-- Gasi se, ne briše: promjena je poništiva jednim `UPDATE`-om natrag, a redak
-- ostaje vidljiv u Manageru kao trag odluke.
--
-- USPUT RJEŠAVA I DRUGI NALAZ: „Javni sadržaji" je stajao pod DVIJE kategorije
-- (Community & Social Services / Public Services) i time na karti davao jedan
-- redak u legendi, dvije boje i prekidač koji gasi pola točaka. Gašenjem Id 98
-- natpis ostaje samo na Id 100 (Community & Social Services) i taj kvar nestaje
-- bez ijedne dodatne izmjene.

UPDATE "Configuration"
SET "IncludeInTotals" = false,
    "ShowToClient"    = false
WHERE "Id" = 98
  AND "TableName" = 'POI_fresh';   -- pojas sigurnosti: da Id ne pogodi drugi redak


-- ═══ 2. DUĆANI — IMENA SU ZAMIJENJENA U ODNOSU NA GEOMETRIJU
--
-- Izlaz:
--   Id 44  POI_fresh    (čvorovi/točke)  → „Dućani i komercijalne GRAĐEVINE"
--   Id 29  POI_polygon  (tlocrti zgrada) → „Dućani i komercijalni SADRŽAJI"
--
-- Obrnuto od onoga što jesu. „Građevine" su tlocrti, „sadržaji" su točke.
-- Zamjena je čisto imenovanje — ni jedna zastavica, ni jedan filtar se ne dira.

UPDATE "Configuration"
SET "UserFriendlyName" = 'Dućani i komercijalni sadržaji'
WHERE "Id" = 44 AND "TableName" = 'POI_fresh';

UPDATE "Configuration"
SET "UserFriendlyName" = 'Dućani i komercijalne građevine'
WHERE "Id" = 29 AND "TableName" = 'POI_polygon';


-- ═══ PROVJERA PRIJE COMMIT-a ═══════════════════════════════════════════════
-- Očekuje se:
--   • Id 98 → includeintotals = f, showtoclient = f
--   • Id 44 → „…sadržaji" na POI_fresh, Id 29 → „…građevine" na POI_polygon

SELECT "Id", "TableName", "UserFriendlyName", "IncludeInTotals", "ShowToClient"
FROM "Configuration"
WHERE "Id" IN (29, 42, 44, 98)
ORDER BY "Id";

COMMIT;


-- ═══════════════════════════════════════════════════════════════════════════
-- OTVORENO — NAMJERNO NIJE DIRANO
-- ═══════════════════════════════════════════════════════════════════════════
--
-- 1. PAROVI ČVOR/TLOCRT (upit 2 revizije)
--
--      Shops and Commercial Buildings  POI_polygon 29 + POI_fresh 44  → 103 iste vrste
--      Restaurants and Cafes           POI_polygon 34 + POI_fresh 43  →   8
--      ATMs and Banks                  POI_polygon 30 + POI_fresh 40  →   1
--      Public Services                 POI_polygon 33 + POI_fresh 42  →   1
--
--    Isti dućan u OSM-u zna postojati i kao čvor i kao tlocrt zgrade. Ako je
--    tako mapiran, danas ulazi u ocjenu DVAPUT. Ako nije, dva sloja pokrivaju
--    različite objekte i sve je u redu.
--
--    ⚠ Ovo se NE MOŽE riješiti preimenovanjem — pitanje je brojanja, ne imena,
--       i traži mjerenje nad SAMIM PODACIMA (koliko čvorova iz `POI_fresh` leži
--       unutar tlocrta iz `POI_polygon` s istim `fclass`). Dok to nije
--       izmjereno, ne dirati: gašenje jednog sloja bi izgubilo objekte koji
--       postoje samo u njemu.
--
-- 2. `beauty_shop` I `"beauty shop"` u `TypeValues` konfiguracije 44
--
--    Ista vrijednost, jednom s podvlakom, jednom s razmakom. Izgleda kao
--    greška pri unosu, ALI usporedba u `ConfigurationPointFilter` je doslovna
--    (uz neosjetljivost na velika/mala slova) — pa ako u podacima postoje redci
--    s razmakom, brisanje te vrijednosti ih gubi.
--
--    Prvo izmjeri, pa tek onda briši:
--
--      SELECT fclass, count(*) FROM "POI_fresh"
--      WHERE lower(fclass) IN ('beauty_shop', 'beauty shop')
--      GROUP BY fclass;
--
-- 3. Kategorija „Traffic noise": `IsNegative = true`, a
--    `NegativeImpactMaxDistanceKm = NULL` → rizik vrijedi neograničeno daleko.
--    Traži odluku o vrijednosti; v. `fix-noise-layer-names.sql`.
-- ═══════════════════════════════════════════════════════════════════════════
