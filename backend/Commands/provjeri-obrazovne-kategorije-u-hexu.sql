-- ═══════════════════════════════════════════════════════════════════════════
-- JESU LI RAZDVOJENE OBRAZOVNE KATEGORIJE UŠLE U HEX
-- ═══════════════════════════════════════════════════════════════════════════
--
-- SAMO ČITA.
--
-- `category_scores` je JSONB ključan ID-em kategorije. Popis „top 12" ne
-- dokazuje ništa: nove obrazovne kategorije dobile su nove, visoke ID-eve i
-- lako padnu izvan prvih dvanaest. Zato se ovdje ključevi IMENUJU.
--
-- ⚠ Promijeni verziju ako gledaš neku drugu.
-- ═══════════════════════════════════════════════════════════════════════════

\pset pager off
\set VER '3.5'


-- ═══ 1. SVI KLJUČEVI S IMENIMA ═════════════════════════════════════════════
--
-- ⚠ ŠTO OČEKUJEŠ:
--   • ČETIRI obrazovna retka: Kindergartens, Primary schools,
--     Secondary schools, Higher education
--   • stara „Educational Institutions" (Id 24) NE SMIJE se pojaviti
--
-- `__meta__` nije kategorija nego zapis samog precomputea — ignoriraj ga.

WITH kljucevi AS (
    SELECT jsonb_object_keys(category_scores) AS kljuc
    FROM hex_scores
    WHERE scoring_version = :'VER'
)
SELECT
    k.kljuc,
    COALESCE(cat."UserFriendlyName", cat."Name", '(nije kategorija)') AS naziv,
    cat."SemanticTags"    AS oznake,
    cat."DefaultWeight"   AS tezina,
    count(*)              AS celija
FROM kljucevi k
/* Usporedba ide KAO TEKST, bez casta ključa u `int`. Postgres ne jamči da će
   uvjet `kljuc ~ '^[0-9]+$'` biti izvrijednjen prije casta, pa je prva verzija
   ovog upita pucala na ključu `__meta__` (zapis samog precomputea, nije
   kategorija). Cast ide na `Id`, koji je uvijek broj. */
LEFT JOIN public."Categories" cat ON cat."Id"::text = k.kljuc
GROUP BY k.kljuc, cat."UserFriendlyName", cat."Name", cat."SemanticTags", cat."DefaultWeight"
ORDER BY celija DESC;


-- ═══ 2. SAMO OBRAZOVANJE — KRATAK ODGOVOR ══════════════════════════════════
--
-- ⚠ Mora vratiti ČETIRI retka, svaki s `celija > 0`.
--   • nula redaka          → razdvajanje nije prošlo, ili hex je stariji od njega
--   • redak s `celija = 0` → kategorija postoji, ali je hex nije vidio
--                            (nijedan sloj na njoj, ili sloj bez podataka)

SELECT
    cat."Id",
    COALESCE(cat."UserFriendlyName", cat."Name") AS razina,
    cat."DefaultWeight"                          AS tezina,
    cat."TopNPois"                               AS saturacija,
    (SELECT count(*) FROM hex_scores hs
      WHERE hs.scoring_version = :'VER'
        AND hs.category_scores ? cat."Id"::text)  AS celija
FROM public."Categories" cat
WHERE cat."SemanticTags" IS NOT NULL
  AND cat."SemanticTags"::text[] && ARRAY['education']::text[]
ORDER BY cat."DefaultWeight" DESC, cat."Id";


-- ═══ 3. KONTROLA NA JEDNOJ ĆELIJI ══════════════════════════════════════════
--
-- Ako upiti 1 i 2 izgledaju dobro, ovo pokazuje kako to stvarno izgleda u
-- podacima: jedna gradska ćelija s obrazovnim ocjenama po razinama.
-- Vrtići i osnovne škole trebali bi imati sadržaja; fakulteti često nemaju i
-- to je u redu.

SELECT
    hs.h3_index,
    cat."UserFriendlyName"                                   AS razina,
    (hs.category_scores -> cat."Id"::text ->> 'score')::numeric  AS ocjena,
    (hs.category_scores -> cat."Id"::text ->> 'count')::int      AS sadrzaja
FROM hex_scores hs
CROSS JOIN public."Categories" cat
WHERE hs.scoring_version = :'VER'
  AND cat."SemanticTags"::text[] && ARRAY['education']::text[]
  AND cat."DefaultWeight" > 0
  AND hs.category_scores ? cat."Id"::text
  AND hs.h3_index = (
      SELECT h3_index FROM hex_scores
      WHERE scoring_version = :'VER'
      ORDER BY total_score DESC
      LIMIT 1
  )
ORDER BY cat."DefaultWeight" DESC;
