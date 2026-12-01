-- ═══════════════════════════════════════════════════════════════════════════
-- KOJI SLOJEVI UOPĆE MOGU IMENOVATI SVOJU TOČKU
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA. Nije migracija — ništa ne mijenja i ne treba COMMIT.
-- NE TREBA NIJEDNO PROŠIRENJE (v. „Zašto nema unaccent" na dnu).
--
-- POKRENUT I PROVJEREN 5. 9. 2026. na praznom PostgreSQL 16 s lažnom shemom
-- (tipovi prepisani iz EF snapshota: `ColumnDisplayNames` je
-- `character varying[]`). Provjereni rubni slučajevi, svi prolaze:
--   • sloj s praznim nizom stupaca (`ARRAY[]`) — ne ruši upit,
--   • sloj bez kategorije (`CategoryId IS NULL`) — LEFT JOIN ga zadrži,
--   • `ShowToClient = false` — ispada iz sva tri upita,
--   • `ShowToClient IS NULL` — OSTAJE (zadano je „crta se").
--
-- ZAŠTO OVAJ UPIT POSTOJI
-- ───────────────────────
-- Oblačić na kupčevoj karti ispisuje ime objekta kao PODEBLJANI NASLOV. Ime se
-- čita iz para `ColumnDisplayNames` × `columnValues` funkcijom `stopNameFrom`
-- (`Fronted/dream-dwell/src/utils/transitStops.js`), koja traži stupac čiji
-- naziv sadrži jednu od natuknica:
--
--     naziv, name, ime, stajal, stop, station, stanic
--
-- Od 5. 9. 2026. kupčeva karta zove `stopNameFrom` **striktno**: kad nijedan
-- stupac ne odgovara, ime ostaje prazno i oblačić pokaže samo kategoriju.
-- Prije toga je padala na PRVU upotrebljivu vrijednost bilo kojeg stupca, pa je
-- kao naslov znala stajati vrsta objekta („javna zelena površina") ili „da".
--
-- Striktnost je sigurna, ali ima cijenu: sloj koji IMA ime u nekom stupcu, samo
-- pod nazivom izvan popisa natuknica, sada ga tiho gubi. Ovaj upit pokazuje
-- kojih je to slojeva — da se odluči po sloju, a ne pogađa.
--
-- ŠTO S ODGOVOROM (redoslijed izbora, od najboljeg)
-- ─────────────────────────────────────────────────
--   1. Sloj IMA imenski stupac pod čudnim nazivom → **preimenuj naziv stupca u
--      Manageru** (`ColumnDisplayNames`). Konfiguracija rješava svaki grad;
--      grana u `.js` rješava jedan.
--   2. Naziv se ponavlja kroz mnogo slojeva (npr. „Objekt", „Lokal") →
--      dodaj ga u `NAME_COLUMN_HINTS` u `transitStops.js`. Jedno mjesto, svi
--      slojevi.
--   3. Sloj NEMA ime u podacima → ne radi ništa. Oblačić s kategorijom je
--      točan; izmišljeno ime nije.
--
-- ⚠ Rezultat je popis KANDIDATA, ne kvarova. Upit vidi samo NAZIVE stupaca;
--    ima li stupac doista imena ili šifre, vidi se tek u podacima.

\pset pager off


-- ═══ NAPOMENE UZ SVA TRI UPITA ═════════════════════════════════════════════
--
-- ⚠ IZRAZ ZA „IMA LI SLOJ IMENSKI STUPAC" PONAVLJA SE U SVA TRI UPITA.
--    Nije po volji: `WITH` vrijedi samo za naredbu uz koju stoji, a ovo su tri
--    zasebne naredbe. Dijeljenje bi tražilo pogled (`CREATE VIEW`), a to je
--    izmjena baze — preskupo za upit koji samo čita.
--    Ako mijenjaš natuknice, mijenjaj ih NA SVA TRI MJESTA, inače sažetak
--    počne proturječiti popisima iznad sebe.
--
-- `::text[]` nije ukras: stupac je `character varying[]` (v. EF snapshot), pa
-- `COALESCE(varchar[], text[])` traži od planera da razriješi dva tipa. Radi i
-- bez casta, ali izričit cast je jeftiniji od objašnjavanja zašto jednom nije.
--
-- `translate(lower(...))` preslikava `fold()` iz `transitStops.js` znak za
-- znak: č/ć→c, đ→d, ž→z, š→s.
-- ⚠ Za OVIH sedam natuknica (sve bez dijakritika) preklapanje gotovo nikad ne
--    mijenja ishod — „Naziv stajališta" se poklopi na `stajal`, prije nego se
--    do „š" uopće dođe. Preslikavanje stoji zato da upit odgovara na pitanje
--    ISTIM postupkom kojim ga kod odgovara: čim netko doda natuknicu s
--    dijakritikom, razlika postaje stvarna, a nitko se neće sjetiti da je upit
--    imao svoja pravila.

WITH vidljivo AS (
    SELECT
        c."TableName",
        COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS sloj,
        cat."Name"              AS kategorija,
        c."ColumnDisplayNames"  AS stupci
    FROM "Configuration" c
    LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
    -- `IS DISTINCT FROM false` namjerno, ne `= true`: NULL znači „nitko nije
    -- odlučio", a zadano je da se sloj crta (isto pravilo kao `isDrawableForClient`).
    WHERE c."ShowToClient" IS DISTINCT FROM false
),
ocijenjeno AS (
    SELECT
        v.*,
        v.stupci[1] AS prvi_stupac,
        (
            SELECT col
            FROM unnest(COALESCE(v.stupci::text[], ARRAY[]::text[])) AS col
            WHERE translate(lower(col), 'čćžšđ', 'cczsd')
                  ~ '(naziv|name|ime|stajal|stop|station|stanic)'
            LIMIT 1
        ) AS imenski_stupac
    FROM vidljivo v
)


-- ═══ 1. SLOJEVI KOJI IZLAZE KUPCU, A NEMAJU IMENSKI STUPAC ═════════════════
-- Ovo su slojevi čiji oblačić od sada pokazuje SAMO kategoriju.
-- `prvi_stupac` je ono što bi stajalo kao naslov po starom (nestriktnom)
-- ponašanju — po njemu se najbrže vidi je li se izgubilo ime ili smeće.

SELECT
    "TableName",
    sloj,
    kategorija,
    prvi_stupac,
    stupci AS svi_stupci
FROM ocijenjeno
WHERE imenski_stupac IS NULL
ORDER BY kategorija NULLS LAST, sloj;


-- ═══ 2. SLOJEVI KOJI IMENSKI STUPAC IMAJU ══════════════════════════════════
-- Kontrola druge strane: ovi su nepromijenjeni. Ako je ovaj popis prazan ili
-- vrlo kratak, natuknice su preuske i problem je u popisu, ne u podacima.
--
-- ⚠ Izvod se ponavlja jer je ovo zasebna naredba — v. napomenu na vrhu.

WITH vidljivo AS (
    SELECT
        COALESCE(c."UserFriendlyName", cat."Name", c."TableName") AS sloj,
        cat."Name"              AS kategorija,
        c."ColumnDisplayNames"  AS stupci
    FROM "Configuration" c
    LEFT JOIN "Categories" cat ON cat."Id" = c."CategoryId"
    WHERE c."ShowToClient" IS DISTINCT FROM false
)
SELECT
    sloj,
    kategorija,
    (
        SELECT col
        FROM unnest(COALESCE(v.stupci::text[], ARRAY[]::text[])) AS col
        WHERE translate(lower(col), 'čćžšđ', 'cczsd')
              ~ '(naziv|name|ime|stajal|stop|station|stanic)'
        LIMIT 1
    ) AS imenski_stupac
FROM vidljivo v
WHERE EXISTS (
    SELECT 1
    FROM unnest(COALESCE(v.stupci::text[], ARRAY[]::text[])) AS col
    WHERE translate(lower(col), 'čćžšđ', 'cczsd')
          ~ '(naziv|name|ime|stajal|stop|station|stanic)'
)
ORDER BY kategorija NULLS LAST, sloj;


-- ═══ 3. SAŽETAK ════════════════════════════════════════════════════════════
-- Jedan redak: koliko ih ima s imenom, koliko bez. Po njemu se odlučuje je li
-- ovo sitno čišćenje konfiguracije ili je popis natuknica premalen.

SELECT
    count(*) FILTER (WHERE ima_ime)     AS slojeva_s_imenom,
    count(*) FILTER (WHERE NOT ima_ime) AS slojeva_bez_imena,
    count(*)                            AS ukupno_vidljivih_kupcu
FROM (
    SELECT EXISTS (
        SELECT 1
        FROM unnest(COALESCE(c."ColumnDisplayNames"::text[], ARRAY[]::text[])) AS col
        WHERE translate(lower(col), 'čćžšđ', 'cczsd')
              ~ '(naziv|name|ime|stajal|stop|station|stanic)'
    ) AS ima_ime
    FROM "Configuration" c
    WHERE c."ShowToClient" IS DISTINCT FROM false
) t;


-- ═══════════════════════════════════════════════════════════════════════════
-- ZAŠTO NEMA `unaccent`
-- ═══════════════════════════════════════════════════════════════════════════
-- Prva verzija ovog upita zvala je `unaccent(col)` i pala je na produkcijskoj
-- bazi:
--
--     ERROR: function unaccent(character varying) does not exist
--
-- `unaccent` je proširenje koje se mora izričito instalirati
-- (`CREATE EXTENSION unaccent`), a to JE izmjena baze. Za upit koji samo čita i
-- služi jednoj odluci to je preskupo — pogotovo jer bi svaka druga instalacija
-- (drugi grad, druga država) morala učiniti isto prije nego pokrene revizijski
-- upit.
--
-- `translate(lower(col), 'čćžšđ', 'cczsd')` radi isto za ono što nam treba,
-- bez ijednog proširenja, i k tome je DOSLOVNI prijevod funkcije `fold()` iz
-- `transitStops.js` — pa upit i kod odgovaraju na isto pitanje na isti način.
--
-- Ograničenje koje `translate` ima, a `unaccent` nema: pokriva samo pet
-- hrvatskih slova. Za instalaciju s drugim pismom (npr. češkim ř, ě) popis
-- znakova treba proširiti ovdje I u `fold()`, da se ne raziđu.
-- ═══════════════════════════════════════════════════════════════════════════
