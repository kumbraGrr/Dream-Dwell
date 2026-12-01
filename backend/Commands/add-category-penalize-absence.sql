-- ═══════════════════════════════════════════════════════════════════════════
-- Zadaća „odsutna kategorija ne ulazi u ocjenu" — Categories.PenalizeAbsence
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ŠTO: novi stupac "PenalizeAbsence" (boolean, NOT NULL, ZADANO FALSE) na
--      tablici "Categories".
--
-- ZAŠTO: do sada je kategorija bez ijednog sadržaja u krugu bila IZBAČENA iz
--      ocjenjivanja — pa je izbacivanje niske ocjene PODIZALO ponderirani
--      prosjek: lokacija BEZ tržnice ocjenjivala se bolje od one s tržnicom.
--      Grana koja bi kaznila prazninu (NoPresentWeight, metoda "no_data")
--      postojala je u kodu, ali filter korak prije nje nikad nije puštao
--      kategoriju do nje — operater je mogao mijenjati težinu i ništa se
--      nije dogodilo.
--
--      Sa stupcem: kategorija s PenalizeAbsence = TRUE i bez sadržaja (uz
--      uvjet da je njezin sloj stvarno upitan) ulazi u ocjenu kao redak s
--      kaznom. FALSE (zadano) = ponašanje nepromijenjeno: nijedna postojeća
--      analiza ne mijenja brojku dok operater ne odluči drugačije.
--
-- ZAŠTO ZADANO FALSE: uključiti kaznu je PROIZVODNA odluka („je li nedostatak
--      škole nalaz o lokaciji?"), ne tehnička. Ide po kategoriji, iz Managera,
--      kao vidljiv korak — nikako globalni prekidač.
--
-- Napomena uz EF: stupac je mapiran konvencijom (PascalCase, kao i ostali
-- stupčevi te tablice u bazi). DbSet "Categories" već postoji.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE "Categories"
    ADD COLUMN IF NOT EXISTS "PenalizeAbsence" boolean NOT NULL DEFAULT FALSE;

-- Samoprovjera: stupac postoji i nije NULL za nijedan redak.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'Categories' AND column_name = 'PenalizeAbsence'
    ) THEN
        RAISE EXCEPTION 'Categories.PenalizeAbsence nije dodan — provjeri grešku iznad';
    END IF;
END $$;
