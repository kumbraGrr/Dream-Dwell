-- ═══════════════════════════════════════════════════════════════════════════
-- DVIJE KATEGORIJE ZA ISTU STVAR (i sloj potresa bez vrijednosti)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija, ne treba COMMIT.
--
-- Izvještaj za Ulicu Vilima Korajca 37 (27. 9. 2026.) u 4.1 ima parove:
--     Zdravstvene ustanove 10,0   ·   Zdravstvo 6,0
--     Parking, benzinske postaje i EV punionice 4,6   ·   Benzinske postaje 4,1
-- Ista vrsta sadržaja ocijenjena dvaput, s različitim ocjenama. Odluka (spojiti,
-- preimenovati ili jednu isključiti iz ocjene) je u Manageru — ovaj upit samo
-- pokazuje koje konfiguracije hrane koju kategoriju.

\pset pager off

-- ═══ 1. KATEGORIJE SA SLIČNIM NAZIVOM ══════════════════════════════════════
SELECT c."Id", c."Name", c."SemanticTags", c."DefaultWeight", c."TotalScoreWeight"
FROM public."Categories" c
WHERE c."Name" ILIKE ANY (ARRAY['%zdrav%', '%health%', '%benzin%', '%fuel%', '%parking%', '%punion%'])
ORDER BY c."Name";

-- ═══ 2. KOJE TABLICE / KONFIGURACIJE IH PUNE ═══════════════════════════════
-- Ista tablica pod dvije kategorije = isti sadržaj brojan dvaput.
SELECT c."Name" AS kategorija, cfg."Id" AS konfiguracija, cfg."TableName",
       cfg."TypeColumn", cfg."IncludeInTotals", cfg."IsInformationOnly"
FROM public."Configuration" cfg
JOIN public."Categories" c ON c."Id" = cfg."CategoryId"
WHERE c."Name" ILIKE ANY (ARRAY['%zdrav%', '%health%', '%benzin%', '%fuel%', '%parking%', '%punion%'])
ORDER BY cfg."TableName", c."Name";

-- ═══ 3. SLOJ POTRESA: STUPCI I VRIJEDNOSTI ═════════════════════════════════
-- Izvještaj ispisuje samo „Najveći intenzitet potresa" bez vrijednosti.
-- Ekstraktor (reportContent.extractEarthquakeIntensity) traži stupac čiji
-- prikazni naziv sadrži intenzit/mcs/msk/ems/stupanj, a inače vrijednost
-- oblika VII / VII-VIII / 7. Ovdje se vidi što je stvarno konfigurirano.
SELECT cfg."Id", cfg."TableName", cfg."ColumnNames", cfg."ColumnDisplayNames",
       cfg."OnlyCountWhenContainsLocation"
FROM public."Configuration" cfg
WHERE cfg."TableName" ILIKE '%potres%' OR cfg."TableName" ILIKE '%seizm%';
