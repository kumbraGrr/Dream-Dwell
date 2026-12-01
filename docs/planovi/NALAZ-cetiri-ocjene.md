# Zašto ista adresa daje četiri različite ocjene

Nalaz od 6. 9. 2026. Sve provjereno čitanjem koda i izlazima iz baze.

> **STANJE 9. 9. 2026.: prijedlog iz „Jedan mjerodavan izračun" je IZVEDEN.**
> `POST /api/Score/for-location` postoji i na njemu su sva tri ekrana; karta
> više ne sastavlja POI-je (`ScoreResults.js`), a tlocrt zgrade se razrješava na
> serveru kad ga pozivatelj nema. Tablica ispod opisuje stanje PRIJE toga i
> ostaje kao zapis uzroka — ne kao opis današnjeg koda. Što je ostalo otvoreno:
> `calculate-from-data` i `location-score-from-data` su još žive druge formule
> bez pozivatelja (AI_CONTEXT §5, backlog 5a), a zamrznuta snimka je i dalje
> zaseban broj — sada uz `scoreCalc` zapis o tome kako je nastala.

## Kratko

Ocjena se ne računa na jednom mjestu. **Ulaz za izračun sastavlja se na tri
odvojena mjesta, a četvrti broj je zamrznuta snimka.** Svako od tih mjesta ima
vlastita pravila filtriranja i sadržavanja, i ona su se razišla.

**Stanje prije popravka:**

| Ekran | Model | Tko slaže POI-je | Šalje tlocrt zgrade? | `QueriedCategoryIds`? |
|---|---|---|---|---|
| `/map` (Details) | ovisi o izvoru | `ScoreResults.js` (klijent) | **da** | ne |
| `/analiza` (kupac) | znanstveni | `CustomerScoreService` (server) | **ne** | **da** |
| Ugađanje ocjene | znanstveni | `ScoreTuner.js` (klijent) | **ne** | ne |
| Izvještaj DOCX/PDF/link | zamrznuto | snimka u trenutku dijeljenja | — | — |

Dok god postoje tri sastavljača ulaza, brojke će se razilaziti — i razilazit će
se **iznova** nakon svake izmjene, jer nitko ne mijenja sva tri.

## Što je dosad popravljeno (i nije bilo dovoljno)

1. **Izvor ocjene.** `LocationScoreSource` je bio `Hex`, pa je `/map` pokazivao
   15-minutni gradski indeks, a kupac znanstveni model. Prebačeno na `Hybrid`,
   uz popravak da `hybrid` uzima ocjenu iz API-ja, a iz hexa samo percentile.
2. **Tuđi hex.** `H3ScoreService` je tražio hex u okviru ±0,1° (**±11 km**) i
   vraćao najbliži red bez provjere udaljenosti. Konfigurirana verzija `1.1`
   ima 4631 redak (naspram 114873 u `1.2`) i **oko Gospodske 32 nema nijedan**,
   pa se vraćao hex kilometrima dalje — kao ocjena te adrese. Dodana provjera
   udaljenosti; verzija prebačena na `1.2`.
3. **Sadržavanje poligona u tuneru.** Slao je GRUPNU zastavicu za svaki poligon
   u grupi; ako je lokacija bila u ijednom, svi su išli kao „na 0 m". Za rizike
   (31 % težine) to ruši ocjenu. Popravljeno na po-poligonsko.

Svaki od ta tri je bio stvaran kvar. Nijedan nije bio *uzrok* razilaženja —
samo simptom istog uzroka.

## Preostale razlike, konkretno

**Tlocrt zgrade.** `/map` šalje `buildingGeometry` kad je zgrada odabrana
(`SearchBox.js:227, 278`), pa backend radi preklapanje poligon-na-poligon uz
prag ≥ 50 %. Tuner i kupčev put ga **ne šalju** (`CustomerScoreService` nema
nijedno spominjanje) i rade točka-u-poligonu. Za zonske slojeve — buka,
opasnosti, naselja — to mijenja `containsSearchedLocation`, dakle udaljenost 0
naspram stvarne, dakle ocjenu.

**Popis upitanih kategorija.** Samo kupčev put puni `QueriedCategoryIds` i
`ConfiguredCategoryIds`. Danas je to bezopasno jer je `PenalizeAbsence` svugdje
`false` — ali čim se uključi (a to je otvorena odluka), `/analiza` i `/map` će
se razići, i to tiho.

**Zamrznuta snimka.** Podijeljeni izvještaj čuva `scoreDataJson` iz trenutka
dijeljenja. Razlika prema živom ekranu je namjerna, ali je ipak četvrti broj.

## Prijedlog: jedan mjerodavan izračun

Uvesti **`POST /api/Score/for-location`** koji prima
`{ lat, lon, buildingGeometry?, categoryOverrides? }`, sam sastavi POI-je na
serveru i vrati ocjenu. `/map`, tuner i `/analiza` zovu isto.

Zašto server: `CustomerScoreService.BuildRequestAsync` to **već radi** i jedini
ispravno puni `QueriedCategoryIds`/`ConfiguredCategoryIds`. Treba ga izložiti
internoj shemi i dopustiti mu `buildingGeometry` i `categoryOverrides`.

Što se time dobiva:

- jedna definicija „koji POI-ji ulaze u ocjenu", pa razilaženje **ne može** nastati;
- klijent prestaje slati stotine POI-ja u tijelu zahtjeva;
- tuner i kupac po građi daju isti broj.

Što se gubi i treba svjesno prihvatiti:

- `/map` više ne bi mogao ocjenjivati iz POI-ja koje je već dohvatio — bio bi
  još jedan poziv (ali manji od sadašnjeg tijela);
- klizači „Važnost" u `ScoreResults` moraju ići kroz isti put.

⚠ Ovo je zahvat na **kupčevom, plaćenom putu**. Ne raditi ga usput: treba mu
test pariteta (ista adresa kroz sva tri ekrana daje isti broj) prije nego se
stari putovi maknu.

## Što provjeriti prije toga

Da se zna koliko razlike ostaje nakon već napravljenih popravaka, treba
**rebuild i backenda i frontenda**, pa ista adresa kroz tri ekrana. Tuner sada
uz svaku lokaciju ispisuje što je poslao (`N grupa · N sadržaja · N poligona ·
N kategorija u ocjeni`) — ta linija je najbrži put do odgovora je li preostala
razlika u ulazu ili drugdje.
