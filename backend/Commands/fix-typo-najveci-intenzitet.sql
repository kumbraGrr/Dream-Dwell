-- Naziv sloja u izvještaju („Napomene iz prostornih podataka") glasi
-- „Navjeći intenzitet potresa" — tipfeler u Configuration."UserFriendlyName".

BEGIN;
SET LOCAL search_path TO public;

UPDATE public."Configuration"
   SET "UserFriendlyName" = replace("UserFriendlyName", 'Navjeći', 'Najveći')
 WHERE "UserFriendlyName" LIKE '%Navjeći%';

UPDATE public."Categories"
   SET "UserFriendlyName" = replace("UserFriendlyName", 'Navjeći', 'Najveći')
 WHERE "UserFriendlyName" LIKE '%Navjeći%';

DO $verify$
BEGIN
    IF EXISTS (SELECT 1 FROM public."Configuration" WHERE "UserFriendlyName" LIKE '%Navjeći%')
    OR EXISTS (SELECT 1 FROM public."Categories"    WHERE "UserFriendlyName" LIKE '%Navjeći%') THEN
        RAISE EXCEPTION 'Tipfeler „Navjeći" i dalje postoji';
    END IF;
END
$verify$;

COMMIT;
