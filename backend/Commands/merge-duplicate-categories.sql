-- ═══════════════════════════════════════════════════════════════════════════
-- SPAJANJE DUPLICIRANIH KATEGORIJA
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Izvještaj za Ulicu Vilima Korajca 37 ocjenjivao je istu vrstu sadržaja dvaput:
--     Zdravstvene ustanove 10,0   ·   Zdravstvo 6,0
--     Parking, benzinske postaje i EV punionice 4,6   ·   Benzinske postaje 4,1
--
-- ŠTO RADI (za svaki par „zadrži ← spoji"):
--   1. konfiguracije spojene kategorije prebaci na zadržanu (Configuration.CategoryId);
--   2. zadržanoj doda semantičke oznake spojene (unija, bez duplikata);
--   3. obriše spojenu kategoriju.
-- Težine, pragovi i nazivi ZADRŽANE kategorije ostaju kakvi jesu.
--
-- SIGURNOSNE PROVJERE (skripta puca i sve vraća ako):
--   • naziv ne pogađa TOČNO jednu kategoriju (pogađa se po nazivu ili
--     UserFriendlyName, bez obzira na velika/mala slova);
--   • bi nakon spajanja ista tablica ulazila u zadržanu kategoriju kroz dvije
--     konfiguracije s preklapajućim tipovima — to bi isti sadržaj brojalo
--     DVAPUT. Tada prvo u Manageru ugasi/obriši jednu od njih pa ponovi.
--   • bi se brisala kategorija 27 (buka; `precompute.py` je traži po Id-u).
--
-- IDEMPOTENTNO: ako spojene kategorije više nema, a zadržana postoji, par se
-- preskače — skripta se smije pokrenuti ponovno.
--
-- NAKON POKRETANJA: ponovno pokreni `backend/Scripts/hex_scores/precompute.py`.
-- `hex_scores` čuva ocjene po Id-u kategorije, pa do tada karta i izvještaj po
-- hex izračunu i dalje vide staru, obrisanu kategoriju.
--
-- Parovi su početne vrijednosti za Zagreb (Korajca 37); drugi par ili drugi
-- smjer (koja se zadržava) mijenja se samo u INSERT-u ispod.

BEGIN;
SET LOCAL search_path TO public;

CREATE TEMP TABLE _spoji (
    keep_name text NOT NULL,
    drop_name text NOT NULL
) ON COMMIT DROP;

INSERT INTO _spoji (keep_name, drop_name) VALUES
    ('Zdravstvene ustanove',                      'Zdravstvo'),
    ('Parking, benzinske postaje i EV punionice', 'Benzinske postaje');

DO $merge$
DECLARE
    r          record;
    keep_ids   int[];
    drop_ids   int[];
    keep_id    int;
    drop_id    int;
    moved      int;
    dup        text;
BEGIN
    FOR r IN SELECT * FROM _spoji LOOP
        SELECT array_agg(c."Id") INTO keep_ids
          FROM public."Categories" c
         WHERE lower(trim(c."Name")) = lower(trim(r.keep_name))
            OR lower(trim(coalesce(c."UserFriendlyName", ''))) = lower(trim(r.keep_name));

        SELECT array_agg(c."Id") INTO drop_ids
          FROM public."Categories" c
         WHERE lower(trim(c."Name")) = lower(trim(r.drop_name))
            OR lower(trim(coalesce(c."UserFriendlyName", ''))) = lower(trim(r.drop_name));

        IF coalesce(array_length(keep_ids, 1), 0) <> 1 THEN
            RAISE EXCEPTION 'Zadržana kategorija "%" pogađa % redaka (Id: %). Treba točno jedan — ispravi naziv u _spoji.',
                r.keep_name, coalesce(array_length(keep_ids, 1), 0), keep_ids;
        END IF;
        keep_id := keep_ids[1];

        IF coalesce(array_length(drop_ids, 1), 0) = 0 THEN
            RAISE NOTICE 'Par "%" ← "%": spojene kategorije nema — već spojeno, preskačem.', r.keep_name, r.drop_name;
            CONTINUE;
        END IF;
        IF array_length(drop_ids, 1) > 1 THEN
            RAISE EXCEPTION 'Spojena kategorija "%" pogađa više redaka (Id: %). Treba točno jedan.', r.drop_name, drop_ids;
        END IF;
        drop_id := drop_ids[1];

        IF drop_id = keep_id THEN
            RAISE EXCEPTION 'Par "%" ← "%" pogađa istu kategoriju (Id %).', r.keep_name, r.drop_name, keep_id;
        END IF;
        IF drop_id = 27 THEN
            RAISE EXCEPTION 'Kategorija 27 je buka i precompute.py je traži po Id-u — ne brišem je.';
        END IF;

        -- Dvostruko brojanje: ista tablica kroz dvije konfiguracije čiji se
        -- tipovi preklapaju (NULL/prazno TypeValues = svi redci tablice).
        SELECT string_agg(format('Configuration %s i %s (tablica %s)', a."Id", b."Id", a."TableName"), '; ')
          INTO dup
          FROM public."Configuration" a
          JOIN public."Configuration" b
            ON a."Id" < b."Id"
           AND lower(a."TableName") = lower(b."TableName")
         WHERE a."CategoryId" IN (keep_id, drop_id)
           AND b."CategoryId" IN (keep_id, drop_id)
           AND a."CategoryId" <> b."CategoryId"
           AND (
                coalesce(cardinality(a."TypeValues"), 0) = 0
             OR coalesce(cardinality(b."TypeValues"), 0) = 0
             OR a."TypeValues" && b."TypeValues"
           );
        IF dup IS NOT NULL THEN
            RAISE EXCEPTION 'Spajanje "%" ← "%" bi isti sadržaj brojalo dvaput: %. Ugasi/obriši jednu konfiguraciju u Manageru pa pokreni ponovno.',
                r.keep_name, r.drop_name, dup;
        END IF;

        UPDATE public."Configuration" SET "CategoryId" = keep_id WHERE "CategoryId" = drop_id;
        GET DIAGNOSTICS moved = ROW_COUNT;

        UPDATE public."Categories" k
           SET "SemanticTags" = (
                 SELECT array_agg(DISTINCT t ORDER BY t)
                   FROM unnest(coalesce(k."SemanticTags", '{}'::text[])
                            || coalesce(d."SemanticTags", '{}'::text[])) AS t
               )
          FROM public."Categories" d
         WHERE k."Id" = keep_id AND d."Id" = drop_id
           AND (coalesce(cardinality(k."SemanticTags"), 0) + coalesce(cardinality(d."SemanticTags"), 0)) > 0;

        DELETE FROM public."Categories" WHERE "Id" = drop_id;

        RAISE NOTICE 'Spojeno: "%" (Id %) ← "%" (Id %), prebačeno konfiguracija: %',
            r.keep_name, keep_id, r.drop_name, drop_id, moved;
    END LOOP;
END
$merge$;

-- ═══ SAMOPROVJERA — puca, ne izvještava ═══════════════════════════════════
DO $verify$
DECLARE
    left_over text;
    orphans   int;
BEGIN
    SELECT string_agg(DISTINCT s.drop_name, ', ') INTO left_over
      FROM _spoji s
      JOIN public."Categories" c
        ON lower(trim(c."Name")) = lower(trim(s.drop_name))
        OR lower(trim(coalesce(c."UserFriendlyName", ''))) = lower(trim(s.drop_name));
    IF left_over IS NOT NULL THEN
        RAISE EXCEPTION 'Migracija nije primijenjena: i dalje postoje kategorije %', left_over;
    END IF;

    SELECT count(*) INTO orphans
      FROM public."Configuration" cfg
     WHERE cfg."CategoryId" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public."Categories" c WHERE c."Id" = cfg."CategoryId");
    IF orphans > 0 THEN
        RAISE EXCEPTION 'Migracija nije primijenjena: % konfiguracija pokazuje na nepostojeću kategoriju', orphans;
    END IF;
END
$verify$;

COMMIT;

-- Pregled nakon spajanja (samo čita):
SELECT c."Id", c."Name", c."UserFriendlyName", c."SemanticTags",
       (SELECT count(*) FROM public."Configuration" cfg WHERE cfg."CategoryId" = c."Id") AS konfiguracija
  FROM public."Categories" c
 WHERE c."Name" ILIKE ANY (ARRAY['%zdrav%', '%benzin%', '%parking%'])
    OR c."UserFriendlyName" ILIKE ANY (ARRAY['%zdrav%', '%benzin%', '%parking%'])
 ORDER BY c."Id";
