-- ═══════════════════════════════════════════════════════════════════════════
-- Parkovi: OSM `park` u kategoriju „Parkovi", vrtni centri iz nje van
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ŠTO JE BILO KRIVO (nađeno 27. 10. 2026., Gospodska 32 — park 17 m od zgrade,
-- a izvještaj piše „Najbliži park / zelenilo: —"):
--
--   • OSM parkovi (`POI_fresh.fclass = 'park'`, 450 točaka) bili su u
--     konfiguraciji 47 → kategorija 9 „Rekreacijski sadržaji", koja NEMA
--     semantičku oznaku `green` / `walkability-parks`. Pješački doseg, „najbliži
--     park" i 1.4 zelenilo prepoznaju parkove po oznaci — pa ih nisu vidjeli.
--   • Konfiguracija 58 → kategorija 15 „Parkovi" (oznake green,
--     walkability-parks) brojala je trgovine i lokale: home_and_garden,
--     gardener, nursery_and_gardening, garden_centre, beer_garden.
--
-- ŠTO SE MIJENJA:
--   cfg 47 (Rekreacijski sadržaji): makni `park`  — ostaju swimming_pool, playground
--   cfg 58 (Parkovi):               dodaj `park`, `village_green`;
--                                   makni home_and_garden, gardener,
--                                   nursery_and_gardening, garden_centre, beer_garden
--   (Vrtni centri i beer_garden nakon ovoga ne pripadaju nijednoj kategoriji;
--    ako ih želiš u „Dućanima" / „Restoranima", dodaj ih u Manageru.)
--
-- POSLJEDICA ZA OCJENU: kategorija „Parkovi" raste lokacijama uz park,
--   „Rekreacijski sadržaji" lagano pada. Ukupna ocjena (`Score/for-location`)
--   se računa uživo i promjena vrijedi odmah. PERCENTILI i heatmapa dolaze iz
--   `hex_scores` (precompute) i ostaju na staroj konfiguraciji dok se ne
--   pokrene `backend/Scripts/hex_scores/precompute.py` (v. skill scoring).
--
-- ⚠️ Id-evi 47 i 58 su OVA (zagrebačka) instalacija. Drugi grad ima druge
--   Id-eve — ondje se isto radi u Manageru → Configuration. Skripta zato
--   provjerava i tablicu i kategoriju, da ne dira krivi redak.
--
-- IDEMPOTENTNO: array_remove/uvjetni dodatak; drugi prolaz ne mijenja ništa.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;
SET LOCAL search_path TO public;

-- 1. „Rekreacijski sadržaji" (cfg 47): park van.
UPDATE public."Configuration"
   SET "TypeValues" = array_remove("TypeValues", 'park')
 WHERE "Id" = 47 AND "TableName" = 'POI_fresh' AND "CategoryId" = 9
   AND 'park' = ANY ("TypeValues");

-- 2. „Parkovi" (cfg 58): trgovine i lokali van.
UPDATE public."Configuration"
   SET "TypeValues" = (
         SELECT coalesce(array_agg(v ORDER BY ord), '{}')
           FROM unnest("TypeValues") WITH ORDINALITY AS t(v, ord)
          WHERE v NOT IN ('home_and_garden', 'gardener', 'nursery_and_gardening',
                          'garden_centre', 'beer_garden'))
 WHERE "Id" = 58 AND "TableName" = 'POI_fresh' AND "CategoryId" = 15;

-- 3. „Parkovi" (cfg 58): park i village_green unutra (samo ako ih nema).
UPDATE public."Configuration"
   SET "TypeValues" = array_append("TypeValues", 'park')
 WHERE "Id" = 58 AND "TableName" = 'POI_fresh' AND "CategoryId" = 15
   AND NOT ('park' = ANY ("TypeValues"));

UPDATE public."Configuration"
   SET "TypeValues" = array_append("TypeValues", 'village_green')
 WHERE "Id" = 58 AND "TableName" = 'POI_fresh' AND "CategoryId" = 15
   AND NOT ('village_green' = ANY ("TypeValues"));

-- Samoprovjera koja PUCA.
DO $verify$
DECLARE
    tv58 text[];
    tv47 text[];
BEGIN
    SELECT "TypeValues" INTO tv58 FROM public."Configuration" WHERE "Id" = 58 AND "CategoryId" = 15;
    SELECT "TypeValues" INTO tv47 FROM public."Configuration" WHERE "Id" = 47 AND "CategoryId" = 9;
    IF tv58 IS NULL OR tv47 IS NULL THEN
        RAISE EXCEPTION 'Konfiguracije 47/58 nisu nađene s očekivanim kategorijama (baza=%) — provjeri Id-eve u Manageru', current_database();
    END IF;
    IF NOT ('park' = ANY (tv58)) OR 'park' = ANY (tv47) THEN
        RAISE EXCEPTION 'park nije premješten u Parkove (cfg58=%, cfg47=%)', tv58, tv47;
    END IF;
    IF tv58 && ARRAY['home_and_garden','gardener','nursery_and_gardening','garden_centre','beer_garden'] THEN
        RAISE EXCEPTION 'Parkovi i dalje sadrže trgovine/lokale: %', tv58;
    END IF;
    RAISE NOTICE 'OK — Parkovi: %; Rekreacijski sadržaji: %', tv58, tv47;
END
$verify$;

COMMIT;
