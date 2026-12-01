# Ujednačavanje tri izvještaja — DOCX, PDF, web

Inventura i plan. **Faza 1 (inventura) gotova; model još nije izvučen.**

---

## 1. Gdje smo

| | Sekcije | Redaka | Vlastiti dohvati | Novi zajednički moduli |
|---|---|---|---|---|
| **DOCX** | 1 (1.1–1.7), 2, 3, 4 | 2 585 | 4 | education, reportContent, walkability, scoreCategoryFlags |
| **Web** | 1 (1.1–1.7), 2, 3, 4, 5 | 981 | 0 | + marketPrices, infoLayerCollapse |
| **PDF** | **1–12, druga imena i redoslijed** | 1 253 | 0 | **nijedan od novih** |

DOCX i web su strukturno poravnati. PDF je zapravo drugi dokument.

Web snapshot je najčišći **model podataka** — čist JSON, bez ijednog vlastitog
dohvata, sve mu se predaje izvana. Zato on postaje jedini izvor istine, a sva
tri formata samo renderiraju.

---

## 2. Što PDF ima, a drugi nemaju

Po dogovoru: ide u sve.

### 2.1 Tumačenje ocjene (`scoreInterpretationPdf.js`)

`computeVerdictKey`, `zoneLabelForPdf`, `primaryZonePercentile` — pretvaraju
ocjenu i percentil u rečenicu („izvrsna", „vrlo dobra", „prosječna"), s istim
pragovima kao `ScoreResults` na ekranu.

Koriste ga samo PDF i `ScoreResults`. **DOCX i web nemaju verdikt** — imaju
brojku i postotak, ali ne i rečenicu koja ih tumači. Podaci već postoje u
snapshotu (`percentileRank`, `zonePercentiles`), samo se ne pretvaraju u sud.

### 2.2 Usporedba lokacija (A / B / C)

Tablica koja uspoređuje do tri lokacije: adresa, ukupno sadržaja, broj po
kategorijama, i vremena putovanja po odredištu.

DOCX i PDF je imaju. **Web je nema uopće** — `compareA/B/C` se ne pojavljuje u
snapshotu.

---

## 3. Što DOCX ima, a web i PDF nemaju

Sekcija 4 u DOCX-u ima deset blokova, web tri, PDF dva.

| Blok | DOCX | Web | PDF |
|---|:--:|:--:|:--:|
| Opći dojam lokacije | ✓ | ✓ | ✓ |
| Pozicija u širem kontekstu | ✓ | ✓ | ✓ |
| **15-minutna četvrt — esencijali pješice** | ✓ | ✗ | ✗ |
| **Najbolji profil korisnika** | ✓ | ✗ | ✗ |
| **SWOT** | ✓ | ✗ | ✗ |
| Stručni komentar (AI) | ✓ | ✓ | ✓ |
| Što to znači u praksi | ✓ | ✓ | ✗ |
| **Za koga jest / nije idealna** | ✓ | ✗ | ✗ |
| **Usporedba (kontekst)** | ✓ | ✗ | ✓ |
| **Tumačenje ocjene (verdikt)** | ✗ | ✗ | ✓ |

---

## 4. Usput pronađeno i popravljeno

**Inverzija rizika u SWOT-u.** Isti bug koji sam ranije popravio na tri mjesta
promakao je u SWOT kvadrantu „Prijetnje":

```js
.filter((s) => categoryShowsNegativeImpact(s) && (s.score ?? 0) >= 5)
```

Na negativnoj kategoriji `score >= 5` znači da je opasnost **daleko**. SWOT je
dakle nabrajao **najsigurnije** kategorije kao „Povišen rizik". Zamijenjeno s
`negativeCategoryIsAConcern`.

To je četvrto mjesto s istom greškom. Razlog zašto se ponavlja: pragovi su se
pisali inline, svaki put ispočetka. Konvencija je sada u `CLAUDE_NOTES.md` §3.11,
a pravilo je jednostavno — **rizik se nikad ne bandira inline**.

---

## 5. Plan — IZVRŠENO

### Faza A — model ✅

`buildShareReportSnapshot` sada nosi **sve** što ijedan format prikazuje. Novo:

| Modul | Sadrži |
|---|---|
| `reportConclusion.js` | verdikt, 15-min esencijali, profil korisnika, SWOT, za koga jest/nije |
| `reportCompare.js` | usporedba konteksta (3 dimenzije), usporedba lokacija A/B/C, zaključna rečenica |
| `reportModel.js` | async omotač — razriješi tržišni kontekst, pa sagradi snapshot |

Provjereno da je faza **aditivna**: 5 novih polja, **0 promjena** u postojećima
(usporedba izlaza prije i poslije, polje po polje).

### Faza B — DOCX čita model ✅

Uklonjena 3 vlastita dohvata. Bitno: DOCX je printao **neponderirani prosjek**
iz `stats-by-settlement`, bez filtra preciznosti i bez `MarketPriceLevels`
lanca — dakle **drugu cijenu nego ekran**, a oba su pisala „prosječne cijene".
Sada oba pišu medijan 3.635 €/m², Podsused - Vrapče, 59 oglasa.

Dodano u DOCX: verdikt (dosad samo PDF), usporedba A/B/C (generator ju je
primao kao prop i **tiho bacao**).

### Faza C — PDF na 5 sekcija i na model ✅

12 sekcija → `1 (1.1–1.5), 2 (2.1–2.2), 3, 4 (4.1–4.8), 5`. Ništa nije ispalo;
karta i legenda kontura ostaju u 1.1.

Uklonjeno: „Prosječne cijene nekretnina po četvrtima bit će dostupne u
DreamDwell V1.2" — obećanje budućih podataka, još na stranici davno nakon što
podaci postoje.

  Dodano u PDF: 15-minutna četvrt, profil korisnika, SWOT, za koga jest/nije,
  usporedba konteksta, zaključna rečenica.

  > **Naknadno dopunjeno.** Faza C je propustila dva bloka koje DOCX i web već
  > imaju, a PDF nije: „Pozicija u širem kontekstu" (zone percentili su bili
  > zavučeni u verdict blok, i to samo primarni) i „Što to znači u praksi"
  > (pros/cons su bili razbašcareni s ocjenama unutar 4.1, bez zasebnog bloka).
  > Sada su oba zasebna potpoglavlja u PDF-u (4.2 i 4.3), pros/cons izvučeni iz
  > 4.1 (preimenovano u „Ocjene po kategorijama i tumačenje"), a zone percentili
  > idu preko istog `scoresData.zonePercentiles` izvora kao DOCX/web — svaka
  > zona, ne samo primarna. Numeracija 4.x pomaknuta je sukladno (4.4–4.10).
  > `reportSync.test.js` prolazi (20/20).

### Faza D — provjera ✅

`src/utils/reportSync.test.js` — 20 testova. Uz to, harness koji jedan model
provuče kroz **sva tri renderera** i usporedi ključne brojke; svih 9 se slaže,
i nijedan renderer ne radi mrežni poziv za podatke (samo logo i font).

---

## 6. Inverzija rizika — šest puta

Ista greška, šest mjesta, svaki put nađena tek kad bi se pojavila drugdje:

| # | Gdje | Uvjet |
|---|---|---|
| 1 | snapshot — razine rizika | `score >= 7 → 'Visok'` |
| 2 | snapshot — nedostaci | `score > 2` |
| 3 | DOCX — razine rizika | `score >= 7` |
| 4 | DOCX — SWOT prijetnje | `score >= 5` |
| 5 | PDF — nedostaci | `score > 2` |
| 6 | DOCX — nedostaci | `score > 2` |

Na negativnoj kategoriji **visoka ocjena znači da je opasnost daleko**. Svaki
od ovih uvjeta je dakle nabrajao **najsigurnije** kategorije kao problem.

Zašto se ponavljalo: prag se pisao inline, svaki put ispočetka. Pravilo je sada
u `CLAUDE_NOTES.md` §3.11 — **rizik se nikad ne bandira inline**, ide isključivo
preko `negativeCategoryIsAConcern` / `riskLevelFromNegativeScore`. Grep potvrđuje
da inline varijanti više nema nigdje.

---

## 7. Što još stoji

- Sekcija 2 se skriva kad nema odredišta putovanja, pa numeracija preskoči 2.
- Jedinica za kriminal i dalje nepotvrđena (`CRIME_UNIT_VERIFIED`), 60.8 je
  možda stopa **razriješenosti**, dakle obrnuto.
- Stari geokodovi se namjerno ne dohvaćaju ponovno.
