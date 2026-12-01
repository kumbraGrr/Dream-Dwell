-- ═══════════════════════════════════════════════════════════════════════════
-- OBRAZOVNE RAZINE KAO ZASEBNE KATEGORIJE
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠ OVO MIJENJA BAZU I MIJENJA OCJENU. Idempotentno je. Pokreće se RUČNO.
-- ⚠ NAKON OVOGA OBAVEZNO PRERAČUNATI `hex_scores` — v. dno.
--
-- NALAZ
-- ─────
-- Sve obrazovne razine dijele JEDNU kategoriju („Educational Institutions").
-- Tablice dostupnosti (1.4, dostupnost automobilom) grupiraju po kategoriji i
-- redak imenuju po NAJBLIŽOJ stavci:
--
--     getCategoryEntryDisplayLabel: items?.length ? getCategoryDisplayName(items[0]) : …
--
-- Posljedica u izdanom izvještaju: redak „Fakulteti i visoka učilišta — 12".
-- Nije bilo 12 fakulteta nego 12 obrazovnih ustanova, a naziv je preuzela
-- Kampusijada jer je slučajno bila najbliža. Čim nje nestane, isti redak se
-- prozove „Vrtići". Naziv retka ovisi o tome tko je bliže — a ne o tome što
-- redak broji.
--
-- To je ujedno i objašnjenje one prividne kontradikcije „1.4: 12 / 1.5: 1":
-- nisu bile dvije brojke za istu stvar, nego jedna za KATEGORIJU i jedna za
-- RAZINU.
--
-- RJEŠENJE JE KONFIGURACIJA, NE GRANA U GENERATORU
-- ────────────────────────────────────────────────
-- Četiri razine dobivaju četiri kategorije. Tablice tada same daju zasebne
-- retke, bez ijedne izmjene koda, i to vrijedi za svaki grad koji razine
-- jednako razdvoji.
--
-- ⚠ TEŽINE SE DIJELE, NE KOPIRAJU
-- ───────────────────────────────
-- Kategorija je nosila `DefaultWeight = 8`. Da sve četiri dobiju 8, obrazovanje
-- bi u ukupnoj ocjeni imalo ČETVEROSTRUKI utjecaj i ocjene bi skočile bez
-- ijednog novog vrtića na terenu. Zato se osmica raspodjeljuje:
--
--     Vrtići           3,0     obitelj s malim djetetom hoda svaki dan
--     Osnovne škole    3,0     isto, i traje osam godina
--     Srednje škole    1,5     dijete već putuje samo, izbor je gradski
--     Fakulteti        0,5     rijetko odlučuje o kupnji stana
--     ───────────────────
--     ukupno           8,0     = kao i prije
--
-- Ovo je POSLOVNA ODLUKA, ne izvod. Mijenja se u Manageru bez koda; zbroj je
-- ono što treba ostati 8 ako se ne želi pomaknuti ukupna ocjena.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL search_path TO public;


-- ═══ 0. STANJE PRIJE ═══════════════════════════════════════════════════════

SELECT c."Id", COALESCE(c."UserFriendlyName", c."TableName") AS sloj,
       c."CategoryId", cat."Name" AS kategorija, cat."DefaultWeight" AS tezina
FROM public."Configuration" c
LEFT JOIN public."Categories" cat ON cat."Id" = c."CategoryId"
WHERE c."TableName" IN ('ElementarySchool', 'High_school', 'Kindergarden')
   OR (c."TableName" = 'POI_fresh' AND c."TypeValues"::text[] && ARRAY['university']::text[])
ORDER BY c."Id";


-- ═══ 1. ČETIRI KATEGORIJE ══════════════════════════════════════════════════
-- Traže se i umeću PO IMENU, pa je ponovno pokretanje bezopasno.
--
-- `SemanticTags` nose i razinu (`education-kindergarten` …): to je DRUGI korak
-- razvrstavanja u `educationBuckets.classify`, pa ustanova koju naziv tablice
-- ne prepozna i dalje padne u točnu razinu umjesto u „Ostale".
--
-- `DistanceDecayFactorKm` je „idealna" udaljenost. Za vrtić je kraća jer se
-- dijete vodi pješice svaki dan; za fakultet duža jer se do njega putuje.

INSERT INTO public."Categories"
    ("Name", "UserFriendlyName", "Section", "SemanticTags",
     "DefaultWeight", "CountWeight", "DistanceWeight", "NoPresentWeight", "IsNegative",
     "DistanceDecayFactorKm", "TopNPois", "TotalScoreWeight",
     -- Obvezni u EF modelu (bool). Bez njih su ostajali NULL i rušili
     -- učitavanje SVIH kategorija — v. fix-categories-null-flags.sql.
     "OnlyCountWhenContainsLocation", "UseAreaScoring", "PenalizeAbsence")
SELECT v.name, v.label, 'Education',
       ARRAY['education', 'walkability-edu', v.tag]::text[],
       v.weight, 1, 1, 1, false,
       v.ideal_km, v.saturation, v.weight,
       false, false, false
FROM (VALUES
    ('Kindergartens',    'Vrtići',                       'education-kindergarten', 3.0, 0.6, 3),
    ('Primary schools',  'Osnovne škole',                'education-primary',      3.0, 0.8, 2),
    ('Secondary schools','Srednje škole',                'education-secondary',    1.5, 1.5, 2),
    ('Higher education', 'Fakulteti i visoka učilišta',  'education-tertiary',     0.5, 2.0, 2)
) AS v(name, label, tag, weight, ideal_km, saturation)
WHERE NOT EXISTS (SELECT 1 FROM public."Categories" c WHERE c."Name" = v.name);


-- ═══ 2. SLOJEVI NA SVOJE KATEGORIJE ════════════════════════════════════════
-- Tablica je mjerodavna za razinu — isto pravilo koje vrijedi i u
-- `educationClassifier` (`Kindergarden` → vrtić, uvijek).

UPDATE public."Configuration" c
SET "CategoryId" = cat."Id"
FROM public."Categories" cat
WHERE cat."Name" = 'Kindergartens' AND c."TableName" = 'Kindergarden';

UPDATE public."Configuration" c
SET "CategoryId" = cat."Id"
FROM public."Categories" cat
WHERE cat."Name" = 'Primary schools' AND c."TableName" = 'ElementarySchool';

UPDATE public."Configuration" c
SET "CategoryId" = cat."Id"
FROM public."Categories" cat
WHERE cat."Name" = 'Secondary schools' AND c."TableName" = 'High_school';

-- Sloj visokih učilišta se traži po VRSTAMA, ne po Id-u: on je nastao ranijom
-- migracijom i broj mu nije zajamčen.
UPDATE public."Configuration" c
SET "CategoryId" = cat."Id"
FROM public."Categories" cat
WHERE cat."Name" = 'Higher education'
  AND c."TableName" = 'POI_fresh'
  AND c."TypeValues" IS NOT NULL
  AND c."TypeValues"::text[] && ARRAY['university']::text[];


-- ═══ 3. STARA KATEGORIJA SE NE BRIŠE, NEGO UMIRUJE ═════════════════════════
-- Brisanje bi povuklo `ON DELETE SET NULL` na svakoj konfiguraciji koja je
-- možda još drži, i izgubilo trag odluke. Umjesto toga: težina 0, pa ne može
-- ući u ukupnu ocjenu, i naziv koji kaže da je umirovljena.
--
-- ⚠ Radi se SAMO ako je ostala bez ijednog sloja. Ako je nešto još drži,
--    ostaje kakva jest i upit 4 to prijavi.

UPDATE public."Categories" cat
SET "DefaultWeight" = 0,
    "TotalScoreWeight" = 0,
    "UserFriendlyName" = 'Obrazovanje (umirovljeno — razine su zasebne)'
WHERE cat."Name" = 'Educational Institutions'
  AND NOT EXISTS (SELECT 1 FROM public."Configuration" c WHERE c."CategoryId" = cat."Id");


-- ═══ 4. SAMOPROVJERA — PUCA, NE IZVJEŠTAVA ═════════════════════════════════

DO $provjera$
DECLARE
    nerazvrstano int;
    zbroj        numeric;
BEGIN
    SELECT count(*) INTO nerazvrstano
    FROM public."Configuration" c
    JOIN public."Categories" cat ON cat."Id" = c."CategoryId"
    WHERE cat."Name" = 'Educational Institutions';

    IF nerazvrstano > 0 THEN
        RAISE EXCEPTION
            'Migracija nije dovrsena: % sloj(eva) jos visi na staroj obrazovnoj kategoriji. Provjeri nazive tablica u koraku 2.', nerazvrstano;
    END IF;

    SELECT COALESCE(SUM("DefaultWeight"), 0) INTO zbroj
    FROM public."Categories"
    WHERE "Name" IN ('Kindergartens', 'Primary schools', 'Secondary schools', 'Higher education');

    -- Zbroj mora ostati 8, inace se ukupna ocjena pomakla bez odluke o tome.
    IF zbroj <> 8.0 THEN
        RAISE EXCEPTION
            'Zbroj obrazovnih tezina je % umjesto 8 — ukupna ocjena bi se pomakla.', zbroj;
    END IF;
END
$provjera$;


-- ═══ 5. STANJE NAKON ═══════════════════════════════════════════════════════

SELECT cat."Id", cat."Name", cat."UserFriendlyName" AS natpis, cat."SemanticTags" AS oznake,
       cat."DefaultWeight" AS tezina, cat."TopNPois" AS saturacija,
       cat."DistanceDecayFactorKm" AS ideal_km,
       (SELECT count(*) FROM public."Configuration" c WHERE c."CategoryId" = cat."Id") AS slojeva
FROM public."Categories" cat
WHERE cat."SemanticTags" IS NOT NULL
  AND cat."SemanticTags"::text[] && ARRAY['education']::text[]
ORDER BY cat."DefaultWeight" DESC, cat."Id";

COMMIT;


-- ═══════════════════════════════════════════════════════════════════════════
-- OBAVEZNO NAKON OVOGA
-- ═══════════════════════════════════════════════════════════════════════════
--   1. dreamdwell-hex-precompute --resolution 10 --version 3.5 --walk-reach-km 1.25 --workers 4
--      (BEZ `--area-key` — mreža mora pokrivati županiju)
--   2. appsettings.json → ClientScoring:HexScoringVersion = "3.5"
--
-- Kategorije su se promijenile, pa `hex_scores.category_scores` dobiva nove
-- ključeve, a ukupna ocjena novu raspodjelu težina. Dok hex nije preračunat,
-- kategorije dolaze po novom, a ukupna ocjena i percentil po starom.
--
-- ŠTO OČEKIVATI U IZVJEŠTAJU
-- ──────────────────────────
-- Tablice dostupnosti dobivaju ČETIRI obrazovna retka umjesto jednog s
-- nestalnim nazivom. Sekcija „Obrazovne institucije" ostaje kakva jest — ona
-- je razine razdvajala i dosad, vlastitim klasifikatorom.
--
-- ⚠ Ukupna ocjena se svejedno može pomaknuti: prije je obrazovanje bilo JEDNA
--    ocjena s težinom 8, sada su četiri ocjene ukupne težine 8. Četvrt s
--    vrtićem i osnovnom školom, a bez srednje i fakulteta, dosad je imala jednu
--    dobru obrazovnu ocjenu; sada ima dvije dobre i dvije slabe. To je
--    TOČNIJE, ali nije isto — i za neke adrese znači nižu ukupnu ocjenu.
-- ═══════════════════════════════════════════════════════════════════════════
