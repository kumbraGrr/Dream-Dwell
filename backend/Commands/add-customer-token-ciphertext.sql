-- Pristupni linkovi: reverzibilni šifrat tokena uz postojeći sažetak
-- (PLAN-analiza-v2, BLOK 1).
--
-- ZAŠTO
-- ─────
-- SHA-256 sažetak ostaje jedini po čemu se token PROVJERAVA (brzo, jedinstveni
-- indeks). Ali token nije lozinka: kupcu već putuje e-poštom u čitljivom
-- obliku i sjedi u adresnoj traci. Prijetnja nije „admin vidi token" nego
-- „dump baze daje radne linkove" — zato uz sažetak ide AES-GCM šifrat kojemu
-- ključ NIJE u bazi (Customer:TokenCipherKey + KeyId u konfiguraciji/okolini,
-- nikad u bazi ni appsettings).
--
-- NULL semantika:
--   "TokenCipher" IS NULL     → token izdan prije ove migracije ili dok ključ
--                               nije bio postavljen; URL mu se ne može prikazati.
--   "TokenCipherKeyId"        → koji je ključ šifrirao, da rotacija ključa ne
--                               znači gubitak SVIH linkova nego samo starijih.
--
-- Idempotentno: sigurno je pokrenuti više puta.

BEGIN;

SET LOCAL search_path TO public;

-- Šifrirani token (AES-GCM), base64: nonce(12) || ciphertext || tag(16).
-- Sažetak OSTAJE i dalje je jedino po čemu se token provjerava.
ALTER TABLE "CustomerAccessTokens"
    ADD COLUMN IF NOT EXISTS "TokenCipher" text NULL;

-- Kojim je ključem šifrirano — da rotacija ključa ne znači gubitak svih linkova.
ALTER TABLE "CustomerAccessTokens"
    ADD COLUMN IF NOT EXISTS "TokenCipherKeyId" text NULL;

-- Samoprovjera: skripta mora glasno pasti ako stupci nisu sjeli.
DO $verify$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'CustomerAccessTokens'
          AND column_name = 'TokenCipher'
    ) THEN
        RAISE EXCEPTION 'Migracija nije prošla: nema stupca TokenCipher (baza=%)',
            current_database();
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'CustomerAccessTokens'
          AND column_name = 'TokenCipherKeyId'
    ) THEN
        RAISE EXCEPTION 'Migracija nije prošla: nema stupca TokenCipherKeyId (baza=%)',
            current_database();
    END IF;

    RAISE NOTICE 'TokenCipher stupci spremni (baza=%).', current_database();
END
$verify$;

COMMIT;
