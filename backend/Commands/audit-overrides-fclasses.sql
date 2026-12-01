-- ═══════════════════════════════════════════════════════════════════════════
-- ŠTO KOJA KONFIGURACIJA „PRISVAJA" I KOME TIME BRIŠE RETKE
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija, ne treba COMMIT ni proširenje.
--
-- MEHANIZAM (`ConfigController.cs:395`, `ConfigurationPointFilter.SuppressClaimed`)
-- ────────────────────────────────────────────────────────────────────────────
--     var claimedFclasses = allEntities
--         .Where(e => e.OverridesGenericFclasses?.Count > 0)
--         .SelectMany(e => e.OverridesGenericFclasses!)
--         .ToHashSet(OrdinalIgnoreCase);
--
--     // za svaku konfiguraciju:
--     if (entity?.OverridesGenericFclasses?.Count > 0) return points;   // sama je mjerodavna
--     return points.Where(p => !claimedFclasses.Contains(p.Type));      // ostalima se briše
--
-- Dakle: konfiguracija s `OverridesGenericFclasses` postaje MJERODAVNA za te
-- vrste, a SVIM ostalima se ti retci izbacuju iz rezultata.
--
-- ⚠ TRI STVARI KOJE SE LAKO PREVIDE
--
--  1. **Skup je GLOBALAN, ne po tablici.** `SuppressClaimed` uspoređuje samo
--     `p.Type` s popisom prisvojenih vrsta — tablicu ne gleda. Ako konfiguracija
--     nad `POI_fresh` prisvoji `post_office`, poštanski uredi nestaju i iz
--     `POI_polygon`, i iz svake druge tablice, u svakoj kategoriji.
--     Zato se prisvajanje NE smije koristiti kao alat protiv dvostrukog
--     brojanja unutar jedne tablice — domet mu je puno širi od namjere.
--
--  2. **Vrijedi i za ugašene konfiguracije.** `allEntities` su SVI redci
--     `Configuration` — bez filtra na `ShowToClient` ili `IncludeInTotals`.
--     Konfiguracija koju je operater ugasio i dalje prisvaja svoje vrste i dalje
--     briše tuđe retke. Gašenje sloja ne poništava njegovo prisvajanje.
--
--  3. **Nema traga u izlazu.** Retci nestanu tiho; nigdje ne piše da ih je
--     netko prisvojio. Sloj s 0 sadržaja izgleda kao sloj bez podataka.
--
-- Zato ovaj upit: prije nego se bilo što prisvoji ili ugasi, mora se vidjeti
-- tko danas što oduzima kome.

\pset pager off


-- ═══ 1. TKO UOPĆE PRISVAJA ═════════════════════════════════════════════════
-- Ako je prazno, mehanizam se ne koristi i `SuppressClaimed` ne radi ništa —
-- što ujedno znači da dvostruko brojanje nitko ne sprječava.

SELECT
    c."Id",
    c."TableName",
    COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS natpis,
    cat."Name"                      AS kategorija,
    c."IncludeInTotals"             AS ukljucen_u_zbrojeve,
    c."ShowToClient"                AS vidljiv_kupcu,
    c."OverridesGenericFclasses"    AS prisvaja
FROM "Configuration" c
LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE c."OverridesGenericFclasses" IS NOT NULL
  AND cardinality(c."OverridesGenericFclasses") > 0
ORDER BY c."TableName", c."Id";


-- ═══ 2. KOME SE TIME BRIŠU RETCI ═══════════════════════════════════════════
-- Svaka konfiguracija koja NEMA vlastito prisvajanje, a čiji `TypeValues`
-- dodiruju prisvojene vrste — njoj se ti retci izbacuju, tiho.
--
-- Stupac `gubi_vrste` je točno ono što ta konfiguracija više ne vraća.
-- Ako je `gubi_vrste` jednak cijelom njezinom `TypeValues`, sloj ostaje PRAZAN.

WITH prisvojeno AS (
    SELECT DISTINCT lower(unnest(c."OverridesGenericFclasses"::text[])) AS fclass
    FROM "Configuration" c
    WHERE c."OverridesGenericFclasses" IS NOT NULL
      AND cardinality(c."OverridesGenericFclasses") > 0
)
SELECT
    c."Id",
    c."TableName",
    COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS natpis,
    cat."Name"  AS kategorija,
    ARRAY(
        SELECT v FROM unnest(c."TypeValues"::text[]) AS v
        WHERE lower(v) IN (SELECT fclass FROM prisvojeno)
    ) AS gubi_vrste,
    cardinality(c."TypeValues") AS ukupno_vrsta,
    -- ⚠ Kad je jednako, sloj nakon suzbijanja nema NIŠTA.
    (cardinality(ARRAY(
        SELECT v FROM unnest(c."TypeValues"::text[]) AS v
        WHERE lower(v) IN (SELECT fclass FROM prisvojeno)
    )) = cardinality(c."TypeValues")) AS ostaje_prazan
FROM "Configuration" c
LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE (c."OverridesGenericFclasses" IS NULL
       OR cardinality(c."OverridesGenericFclasses") = 0)
  AND c."TypeValues" IS NOT NULL
  AND EXISTS (
      SELECT 1 FROM unnest(c."TypeValues"::text[]) AS v
      WHERE lower(v) IN (SELECT fclass FROM prisvojeno)
  )
ORDER BY ostaje_prazan DESC, kategorija, c."Id";
