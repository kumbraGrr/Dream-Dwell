-- ═══════════════════════════════════════════════════════════════════════════
-- BUKA: DVA SLOJA DOBIVAJU VLASTITA IMENA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ OVO MIJENJA BAZU. Idempotentno je (može se pokrenuti više puta), ali traži
--    COMMIT ako ga pokrećeš u transakciji.
--
-- ŠTO SE POPRAVLJA
-- ────────────────
-- Vlasnik je prijavio (5. 9. 2026.):
--
--   „stoji u okolisnim rizicima da je registrirano kao posebno izrazeno bukom
--    dok u teritorijalnoj pripadnosti i rizici stoji podrucje ugrozeno bukom -
--    nema podataka"
--
-- NIJEDNA OD DVIJE REČENICE NIJE NETOČNA. Riječ je o dva različita sloja:
--
--   `Increased_noise_levels`             OnlyCountWhenContainsLocation = true
--        → broji se samo kad poligon SADRŽI adresu. Adresa jest unutra, pa
--          ocjena bilježi rizik. Točno.
--
--   `podrucje_ugrozeno_bukom_poligoni`   OnlyCountWhenContainsLocation = false
--        → `buildZoneChecks` traži tablicu s uzorkom `ugrozeno_bukom`; sloj je
--          uključen u zbrojeve (`IncludeInTotals = true`, provjereno), ali oko
--          te adrese nema nijednog poligona te vrste unutar 15-minutne
--          izokrone. Zato „Nema podataka". Također točno.
--
-- PRAVI UZROK PROTURJEČJA: **obje konfiguracije imaju `UserFriendlyName = NULL`**,
-- pa obje nasljeđuju ime kategorije — „Traffic noise". Kupac vidi isto ime nad
-- dvije različite tvrdnje i čita ih kao jednu koja si proturječi.
--
-- Popravak je zato imenovanje, ne logika. Nijedan redak koda se ne mijenja.
--
-- ⚠ ŠTO SE OVIME NE MIJENJA
--    • ocjena — `UserFriendlyName` ne ulazi ni u jedan izračun;
--    • koji se poligoni vraćaju — zastavice ostaju netaknute;
--    • redak „Područje ugroženo bukom" u pripadnosti — njegov natpis dolazi iz
--      `ZONE_PATTERNS` u kodu, ne iz baze. Zato je ime drugog sloja odabrano da
--      se s njim POKLAPA, pa kupac vidi isti pojam na oba mjesta.

BEGIN;

-- Sloj koji hrani OCJENU (izmjerene/modelirane razine buke).
UPDATE "Configuration"
SET "UserFriendlyName" = 'Povišene razine buke'
WHERE "TableName" = 'Increased_noise_levels'
  AND ("UserFriendlyName" IS NULL OR "UserFriendlyName" = '');

-- Sloj koji hrani PRIPADNOST ZONI. Ime je namjerno isto kao natpis u
-- `ZONE_PATTERNS` („Područje ugroženo bukom") — isti pojam na oba mjesta.
UPDATE "Configuration"
SET "UserFriendlyName" = 'Područje ugroženo bukom'
WHERE "TableName" = 'podrucje_ugrozeno_bukom_poligoni'
  AND ("UserFriendlyName" IS NULL OR "UserFriendlyName" = '');

-- Provjera prije COMMIT-a: očekuju se točno dva retka, s različitim imenima.
SELECT "Id", "TableName", "UserFriendlyName", "IncludeInTotals",
       "OnlyCountWhenContainsLocation"
FROM "Configuration"
WHERE "TableName" IN ('Increased_noise_levels', 'podrucje_ugrozeno_bukom_poligoni')
ORDER BY "TableName";

COMMIT;


-- ═══════════════════════════════════════════════════════════════════════════
-- OTVORENO, NIJE DIRANO OVIM SKRIPTOM
-- ═══════════════════════════════════════════════════════════════════════════
-- Kategorija „Traffic noise" ima `IsNegative = true`, ali
-- `NegativeImpactMaxDistanceKm = NULL`. Prema `AI_CONTEXT.md` to je udaljenost
-- preko koje rizik prestaje vrijediti; bez nje rizik vrijedi neograničeno
-- daleko. Za buku je to gotovo sigurno prestrogo — treba odluka o vrijednosti,
-- pa tek onda izmjena. Ne dirati usput.
-- ═══════════════════════════════════════════════════════════════════════════
