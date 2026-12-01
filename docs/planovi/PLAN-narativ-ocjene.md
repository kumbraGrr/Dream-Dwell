# PLAN — narativ nad ocjenama: „Najizrazitija strana je koncertna dvorana"

Zasebno od `PLAN-analiza-v5.md`, jer je drugačija vrsta problema: ništa nije
pokvareno u smislu da baca grešku. Sve radi točno kako je napisano, a rezultat
je rečenica koja kupcu izgleda neozbiljno — i to u dokumentu koji je platio.

**Link koji je vlasnik poslao NISAM otvarao** — nosi živu propusnicu kupca u
fragmentu. Nalaz je iz koda; ako zatreba potvrda nad tom adresom, potrebna je
samo konfiguracija te kategorije (v. korak 1).

---

## Što kupac vidi

> Najizrazitija strana je koncertna dvorana (10.0/10).

Rečenica je gramatički uredna, brojka je točna, i upravo zato je gora nego da
je očito pokvarena: čita se kao da je proizvod ozbiljno zaključio da je
koncertna dvorana ono najvažnije o toj adresi.

---

## Odakle dolazi — točno

`src/utils/reportConclusion.js`, `buildVerdictHighlight` (oko retka 138):

```js
const positive = (scores || []).filter(
  (s) => !categoryShowsNegativeImpact(s) && Number.isFinite(Number(s.score))
);
const ranked = [...positive].sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0));
const top = ranked[0];
if (topScore >= 8.5) {
  return `Najizrazitija strana je ${topName} (${topScore.toFixed(1)}/10).`;
}
```

Uzima se **kategorija s najvišom ocjenom, i ništa više**. Bez pojma o tome je
li kategorija uopće važna za odluku o stanu, koliko sadržaja stoji iza te
ocjene, i ulazi li kategorija uopće u ukupnu ocjenu.

---

## OCJENA NIJE KRIVA — i to je ključno za popravak

Prva pomisao je da 10.0 za jednu koncertnu dvoranu znači grešku u ocjenjivanju.
Nije. `Services/ScienceBasedScoring.cs`:

```
DiminishingWeight(rank, saturationCount) = 1.0   za rank <= saturationCount
quality = Σ decay(dᵢ) / saturationCount
score   = 1 + quality * 9
```

Dakle 10.0 znači: **unutar idealne udaljenosti ima najmanje onoliko sadržaja
koliko kategorija traži za zasićenje** (`TopNPois`, uz fallback 5). Za nišnu
kategoriju operater sasvim razumno postavi `TopNPois = 1` ili `2` — „jedna je
dovoljna" — i tada JEDNA koncertna dvorana u dometu legitimno daje 10.0.

Ocjena time govori istinu: *„koncertne dvorane su ovdje pokrivene koliko god
mogu biti."* Neozbiljan je zaključak koji netko izvuče iz toga, ne mjerenje.

**Zato se popravak radi u narativu, NE u `ScienceBasedScoring`.** Diranje
zasićenja da bi rečenica bolje zvučala pokvarilo bi ocjene svih kategorija radi
jedne rečenice.

---

## Isti kvar postoji na tri mjesta, ne jednom

Ista logika „visoka ocjena = prednost" hrani i popis prednosti, koji ide u SWOT
„Snage", u PDF i u DOCX:

| datoteka | redak | uvjet |
|---|---|---|
| `utils/buildShareReportSnapshot.js` | ~705 | `score >= 7 && !negative`, sort po ocjeni |
| `utils/detailsPdfGenerator.js` | ~429 | **doslovna kopija** |
| `utils/detailsDocxGenerator.js` | ~912 | **doslovna kopija** |

Tri kopije istog pravila. Popravak samo u prvoj znači da web izvještaj i
`/analiza` prestanu isticati koncertnu dvoranu, a PDF i DOCX nastave — pa
kupac dobije dva dokumenta koji se ne slažu o istoj adresi.

**Postupak je onaj iz tvrdih pravila: izvuci u jednu funkciju, uvezi na sva
tri mjesta, obriši kopije.** Ne „popravi pa prekopiraj".

---

## Što napraviti

### Korak 1 — potvrdi mehanizam prije ijedne izmjene (10 minuta)

Za kategoriju „koncertna dvorana" pogledaj u tablici `Configuration`:
`TopNPois`, `DistanceDecayFactorKm`, `IncludeInTotals`.

```sql
SELECT "Id", "CategoryName", "TopNPois", "DistanceDecayFactorKm",
       "NegativeImpactMaxDistanceKm", "IncludeInTotals"
FROM "Configuration"
WHERE "CategoryName" ILIKE '%koncert%' OR "UserFriendlyName" ILIKE '%koncert%';
```

Ako je `TopNPois` 1 ili 2 — mehanizam je potvrđen i idi dalje. Ako je 5+, onda
u dometu doista ima pet koncertnih dvorana i priča je drukčija: tada je problem
čisto u tome što kategorija nije kriterij za kupnju stana, a ne u zasićenju.

### Korak 2 — ravna greška, popravi je odmah

`buildVerdictHighlight` **ne provjerava `includeInTotals`**. Kategorija koja je
operaterski isključena iz ukupne ocjene i dalje može biti proglašena
„najizrazitijom stranom lokacije". To nije prosudba nego proturječje: ista
kategorija istovremeno ne utječe na ocjenu i objašnjava je.

Isti filtar treba i `pros` (sva tri mjesta).

### Korak 3 — rangiraj po važnosti, ne po ocjeni

Ovdje je stvarna odluka. Tri opcije, po rastućoj cijeni:

**(a) Prag po broju sadržaja** — traži `count >= N` prije nego kategorija smije
biti imenovana. Najjeftinije, ali **pogrešno**: za bolnicu ili vrtić jedan
objekt je legitimno dovoljan, pa bi prag izbacio baš ono što je važno, a
zadržao svaku gustu nišnu kategoriju. **Ne preporučam.**

**(b) Semantičke oznake, koje već postoje** — `categoryMetaById` nosi
`semanticTags` (`transport`, `education`, `shops`, `health`, `parks`…). Naslovna
rečenica smije imenovati samo kategorije s oznakom iz uskog popisa
„o ovome ljudi biraju stan". Ostale se i dalje ocjenjuju i prikazuju u tablici —
samo ne postaju naslov.

Zamka: kategorija bez ijedne oznake tada nikad ne može biti naslov. To je
prihvatljivo (radije nijedna rečenica nego neozbiljna), **ali mora biti
zapisano u komentaru**, jer je to tihi gubitak za stare konfiguracije.

**(c) Operaterska zastavica** — novi stupac na `Configuration`, npr.
`IsHeadlineCategory` ili težina. Dugoročno jedini pošten odgovor: „što je važno
kod kupnje stana" je proizvodna odluka, a ne nešto što se izvodi iz podataka.
Traži migraciju i polje u Manageru.

**Preporuka: (b) sada, (c) upisati kao sljedeći korak.** (b) koristi podatke
koji već postoje i ne traži migraciju; (c) je pravo mjesto za tu odluku kad
bude vremena.

### Korak 4 — izjednačeni rezultati

Više kategorija često ima točno 10.0. `sort` tada zadržava redoslijed iz
odgovora, pa pobjednika bira poredak redaka u bazi. Dvije gotovo iste adrese
mogu dobiti različitu naslovnu rečenicu bez ijedne stvarne razlike.

Uvedi determinističko razrješenje: važnost → broj sadržaja → naziv. Cilj nije
„bolji" pobjednik nego **isti pobjednik za isti ulaz**.

### Korak 5 — kad ništa ne zavrijedi naslov

Ako nakon filtriranja nema kategorije koja smije biti naslov, `highlight` je
`null` i verdikt ostaje u svom osnovnom obliku (samo razred ocjene). **Ne
izmišljaj zamjensku rečenicu i ne padaj natrag na „najvišu bilo koju".**
Pad natrag je upravo ono što bi vratilo koncertnu dvoranu.

---

## Testovi (svaki dokazati da pada)

1. Niša s 10.0 (`koncertna dvorana`, bez relevantne oznake) **ne** postaje
   naslov; naslov uzima kategorija s oznakom `shops`/`transport` i nižom
   ocjenom.
2. Kategorija s `includeInTotals: false` nikad nije imenovana — ni u verdiktu,
   ni u `pros`, ni u SWOT „Snage".
3. Dvije kategorije s identičnom ocjenom → **uvijek isti** pobjednik bez obzira
   na redoslijed u ulaznom nizu (test s `reverse()`).
4. Kad nijedna kategorija ne prolazi filtar, verdikt nema drugu rečenicu — i
   NE pojavljuje se nišna kategorija kao rezerva.
5. Rizične kategorije i dalje su isključene (postojeće ponašanje, ne smije se
   izgubiti pri prepravci).
6. Ista adresa daje **isti** popis prednosti u snimci, PDF-u i DOCX-u — test
   koji zove izvučenu funkciju i uspoređuje s onim što generatori proizvedu.

---

## Što NE raditi

- **Ne dirati `ScienceBasedScoring`.** Ocjena je točna; mijenjati zasićenje
  zbog jedne rečenice znači pomaknuti sve ocjene svih kategorija.
- **Ne dodavati crne liste naziva kategorija** („ako se zove koncertna
  dvorana…"). Prvo preimenovanje u konfiguraciji i pravilo tiho prestane
  vrijediti — ista greška koju `categoryEntryLooksTransport` već izbjegava time
  što gleda oznaku, a na naziv pada tek kad oznake nema.
- **Ne popravljati samo `buildVerdictHighlight`.** Popis prednosti ima isti
  kvar i vidljiviji je (SWOT „Snage" stoji na vrhu zaključka).

---

## Usput nađeno, ide u isti krug — Z1 iz `PLAN-analiza-v5`

Provjeravajući ovo, potvrdio sam zašto `multiZoneSummary` fali u DOCX-u i PDF-u:
**generatori ne čitaju `snapshot.informationLayers` nego si sami iznova izvode
sažimanje informativnih slojeva** (`detailsDocxGenerator.js` ~1745,
`detailsPdfGenerator.js` ~790). `buildShareReportSnapshot` za isto koristi
`collapsePolygonInfoLayer` + `formatMultiZoneSummary`.

Dakle nije riječ o jednom zaboravljenom polju nego o **drugoj implementaciji
istog izvoda** — isti obrazac kao tri kopije `pros` gore. Popravak je isti:
generatori trebaju čitati gotove `informationLayers` iz modela, a vlastiti
izvod obrisati.

To je veći zahvat od „dodaj rečenicu" i zato ga treba raditi **prije** nego se
u generatore doda još jedno polje — svako novo polje udvostručuje posao
kasnijeg spajanja.

---

# STANJE — izvedeno (nadovez na PLAN-analiza-v5)

Sve osim Koraka 1 (SQL nad bazom — operater) i opcije (c) (zastavica na
`Configuration` — treba migraciju i Manager polje; upisano kao sljedeći korak).

## Korak 2 — includeInTotals — izvedeno

`rankPositiveScores` u `utils/reportConclusion.js` filtrira
`includeInTotals !== false` PRIJE rangiranja. Taj poredak jedu sva tri
renderera: `selectPros` (snimka, PDF, DOCX) i `buildVerdictHighlight`.

## Korak 3 — opcija (b): oznake — izvedeno

`HEADLINE_SEMANTIC_TAGS = ['walkability', 'transport', 'education', 'green']`
u `reportConclusion.js`. Vokabular je iz stvarne migracije
(`add-category-semantic-tags.sql`): obitelji se podudaraju i na prefiks, dakle
`education-primary` prolazi, a `risk-noise` ne. Kategorija BEZ oznaka nikad
ne može biti naslov — tihi gubitak za stare konfiguracije je NAMJERAN i
dokumentiran u komentaru konstante.

## Korak 4 — deterministički poredak — izvedeno

Razrješenje: ocjena ↓ → broj sadržaja ↓ → naziv ↑. Isti ulaz daje istog
pobjednika bez obzira na redoslijed redaka u odgovoru (test s obrnutim nizom).

## Korak 5 — bez rezerve — izvedeno

`buildVerdictHighlight` vraća `null` kad nijedna kategorija ne prolazi;
verdikt ostaje u osnovnom obliku. Pad natrag na „najvišu bilo koju" je bio
upravo povratak koncertne dvorane.

## Z1-spajanje („Usput nađeno") — izvedeno

Generatori sada vode granu preko `reportModel.informationLayers`
(`modelInfoLayers`): isti izvod koji crta `InfoLayers` na oba ekrana, uključujući
izostavljanje slojeva prikazanih u 1.5 (`RENDERED_ELSEWHERE`). Vlastiti izvod u
generatorima ostaje samo kao grana za pozive BEZ modela (ad-hoc izvoz). Model je
za ovo dobio `tableName` na sloju (za redak „Konfiguracija (tehnički sloj): …").

Čuvari u `report.purity.test.js`:
- sva tri renderera moraju zvati `selectPros` (pada kad se u bilo kojem vrati
  inline kopija — dokazano);
- DOCX i PDF moraju voditi granu preko `modelInfoLayers` (dokazano preimenovanjem).

## Testovi — svi iz popisa, s dokazima pada

`utils/reportConclusion.test.js` (8) + proširen `reportSync.test.js` (+2) +
proširen `report.purity.test.js` (+3). Načini lomljenja zapisani u komentarima
uz testove; dokazivani ponovljenim uklanjanjem popravka tokom izrade (tagovi,
includeInTotals, tie-break, rizici, fallback, selectPros, modelInfoLayers).

Stanje suitea nakon izvedenoga: 546/546, 33 suitea; build prolazi (poznato
upozorenje `@turf/jsts` source-map, otprije).

## Korak 1 — OSTAJE operateru (nije blokiralo popravak)

```
SELECT "Id", "CategoryName", "TopNPois", "DistanceDecayFactorKm",
       "NegativeImpactMaxDistanceKm", "IncludeInTotals", "SemanticTags"
FROM "Configuration"
WHERE "CategoryName" ILIKE '%koncert%' OR "UserFriendlyName" ILIKE '%koncert%';
```

Odgovor ne mijenja popravak (narativ se rješava po oznakama u oba slučaja), ali
govori je li 10.0 došlo iz zasićenja (`TopNPois` 1-2) ili iz stvarne guste niše.
Ako kategorija treba postati naslovna — dobro mjesto za to je oznaka u Manageru,
dok ne dođe opcija (c).
