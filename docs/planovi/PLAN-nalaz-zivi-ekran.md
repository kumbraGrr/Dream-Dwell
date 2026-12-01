# NALAZ — pregled živog `/analiza`, Ilica 100

Pregledano u pregledniku na produkciji, jedna stvarna analiza (potrošena kvota
21 → 20). Sve niže je **s ekrana**, ne iz koda; gdje sam uzrok potvrdio u kodu,
piše datoteka i redak.

Nalazi su poredani po tome **koliko štete rade povjerenju kupca**, ne po
težini popravka.

---

## Stanje produkcije, usput utvrđeno

- Visine iz DGU-a **rade**: ispod 3D karte piše „Visine su izmjerene zračnim
  snimanjem (DGU)", scena ima 300 zgrada u krugu 250 m. Z2 je živ.
- Vrtuljak s postotkom (`AnalysisLoader`) i polje „Kamo svakodnevno putujete"
  **nisu deployani** — produkcija još vrti stariju verziju čekanja.

---

# A. Proturječja unutar istog dokumenta

Ovo je najgora kategorija: kupac ne treba ništa znati o nekretninama da bi
vidio da si dokument protuslovi.

## A1. „Bolja je od 0 % usporedivih lokacija" uz ocjenu 8,8/10

Doslovno na ekranu:

> Prema dostupnosti sadržaja ovo je **dobra** lokacija (8.8/10).
> **Bolja je od 0 % usporedivih lokacija.**

Dvije greške iz istog korijena, `utils/reportConclusion.js:289` i `:309`:

```js
const pcts = [percentileRank, zoneBest].map(Number).filter(Number.isFinite);
const bestPct = pcts.length > 0 ? Math.max(...pcts) : null;
…
const pctPart = bestPct != null ? ` Bolja je od ${Math.round(bestPct)} % …` : '';
```

`Number.isFinite(0)` je **true**, pa se izostanak percentila (koji na kupčevom,
science putu NE POSTOJI — v. `PLAN-analiza-v4`, C4) provlači kao izmjerena
nula.

Posljedica je dvostruka:
1. ispisuje se rečenica koja tvrdi da je lokacija lošija od svih;
2. razred pada s „vrlo dobra" na „dobra", jer `veryGood` traži
   `bestPct >= 70`.

To je ista zamka na koju kod već upozorava na drugom mjestu („Number(null) is
0, which IS finite" u istoj datoteci) — samo ovdje nije primijenjena.

**Popravak:** odbaciti nulu kao „nema podatka" na kupčevom putu, i razred
odrediti bez percentila kad ga nema (a ne kao da je 0).

## A2. Stručni komentar broji drukčije od tablice ocjena

| | tablica ocjena | stručni komentar |
|---|---|---|
| Obrazovne ustanove | **33** | **42** |
| Javni prijevoz | **49** | **82** |

Izvor razlike: tablica ocjena čita `count` iz ocjenjivanja (backend), a komentar
zbraja kante kategorija u pregledniku (`buildShareReportSnapshot.js:479-482`).
Zbroj triju redaka „Javni prijevoz" u „Sadržaji u okolici" (48 + 33 + 1) daje
točno 82 — dakle komentar zbraja ono što tablica prikazuje odvojeno.

**Ovo je posljedica B1 niže**, ne zaseban kvar.

## A3. SWOT tvrdi da nema rizika, a ista stranica pokazuje 75 dB

> Prijetnje: **Nisu detektirani znatni okolišni rizici.**

Niže na istoj stranici:

> Cestovni promet **75.0 dB** (Lday)

75 dB Lday je iznad svakog praga na koji se itko poziva. `extraThreats` za buku
se očito nije napunio na kupčevom putu. Kupac koji to spoji zaključi da
prijetnje nismo ni gledali.

## A4. Isti rizik pod dva imena

Legenda karte: **„Odron (8)"**. Tablica ocjena: **„Klizišta RIZIK … 10.0/10"**.
Tablica okolišnih rizika: **„Odron — Nema utjecaja"**. Tri mjesta, dva imena,
jedan sloj.

---

# B. Konfiguracija kategorija — jedan korijen, mnogo simptoma

## B1. Sedam kategorija vraća isti skup, i svaka ima točno 81 sadržaj

Iz legende karte, doslovno:

```
Koncertna dvorana (81)      Muzeji i zbirke (81)
Kazališta (81)              Galerija (81)
Kinematografi (81)          Knjižnica (81)
Centar za kulturu … (81)
```

Sedam različitih kategorija, **identičan broj**. To nije slučajnost — sve gađaju
isti podskup i vraćaju istu 81 točku.

Odatle slijedi sve ostalo:

- **„Sadržaji u okolici" ima sedam redaka „Kulturna i povijesna mjesta — 81"**
  jedan ispod drugoga. Također „Javni prijevoz" 3×, „Obrazovne ustanove" 3×,
  „Zdravstvene ustanove" 3×, „Rekreacijski sadržaji" 3×. Tablica se grupira po
  prikaznom imenu, a više konfiguracija dijeli isto ime.
- **„Koncertna dvorana" dobiva 10,0/10** jer ima 81 sadržaj, a ne jedan — pa
  onda i završi kao „Snaga" u SWOT-u. Moja ranija analiza
  (`PLAN-narativ-ocjene.md`) pretpostavila je `TopNPois = 1`; **stvarni uzrok je
  ovaj i gori je**, jer pogađa i ocjenu, ne samo rečenicu.
- **A2** — komentar zbraja duplikate, tablica ne.

**Ovo je prvi zadatak od svih u ovom dokumentu.** Dok se ne razriješi, svaki
popravak narativa je kozmetika nad krivim ulazom.

Provjera u bazi (jedan upit, prije ijedne izmjene):

```sql
SELECT "CategoryName", "UserFriendlyName", "TableName", "IncludeInTotals", "TopNPois"
FROM "Configuration"
WHERE "UserFriendlyName" IN ('Kulturna i povijesna mjesta','Javni prijevoz',
                             'Obrazovne ustanove','Zdravstvene ustanove')
ORDER BY "UserFriendlyName";
```

## B2. Devetnaest kategorija od dvadeset četiri ima točno 10,0/10

Tablica ocjena u centru Zagreba je zid desetki. Ocjena prestaje razlikovati
lokacije čim je adresa iole centralna — a razlikovanje je jedini razlog zbog
kojeg tablica postoji.

Nije nužno kvar (zasićenje je namjerno), ali **jest proizvodni problem**:
kupac koji vidi 19 desetki ne zna što je ovdje dobro. Vrijedi razmisliti o
prikazu koji pokazuje *koliko iznad zasićenja* je kategorija, ili o užem
rasponu za gradsko područje.

## B3. „Hitne službe · 1 sadržaj · najbliže 0 m · 5,5/10"

Vatrogasci na **0 m** i ocjena 5,5. Ili je udaljenost kriva, ili ocjena — u oba
slučaja kupac vidi nešto što ne može biti točno. („0 m" je vjerojatno zaokružena
udaljenost do poligona koji sadrži točku; ocjena je niska jer je zasićenje veće
od 1.)

---

# C. Prikaz

## C1. Adresa je sirovi Nominatim ispis

Prvo što kupac pročita, u zaglavlju i u kartici „Lokacija":

> 100, Ilica, Mjesni odbor Petar Zrinski, Gradska četvrt Donji grad, Zagreb,
> Grad Zagreb, 10000, Hrvatska

Počinje kućnim brojem, sadrži mjesni odbor. Treba: **„Ilica 100, Zagreb"**.
Sastavnice već postoje u `addressDetails` (koriste se za tržišnu cijenu), pa je
ovo slaganje niza, ne novi dohvat.

## C2. Strane zgrade — osam pločica, tri iste

Na ekranu: `Cijela zgrada · J · I · Z · S · I · ZSZ · S · S`

Tri „S", dva „I", i jedan „ZSZ". **Djelomično popravljeno** (8 smjerova +
azimut kad se natpisi sudare), ali ostaje otvoreno: osam pločica je previše za
kupca. Prijedlog za sljedeći krug: za KUPČEV prikaz spojiti plohe unutar istog
sektora u jednu (zadržati zasebne za interni alat), ili srezati na 4–5
najduljih.

## C3. Šest mjeseci s točno 0,0 sati sunca

Mjesečni stupci: I, II, III, X, XI, XII = **0.0**; ostalo 3,5–5,5 h.
Nula sati sunca u prosincu u centru Zagreba nije vjerodostojno ni za sjevernu
fasadu — nešto u zimskom računu (niska visina Sunca + 300 DGU zgrada u sceni)
prezasjenjuje.

**Ovo je moguća regresija odmah nakon prelaska na DGU visine** i vrijedi
provjeriti prije nego se prijeđe na išta drugo: usporediti isti ekran sa
scenom iz OSM-a (privremeno ugasiti bazu) i vidjeti mijenja li se broj.

## C4. Šest puta isto tramvajsko stajalište

„Javni prijevoz u blizini" nabraja osam redaka, od kojih šest počinje
„Britanski trg": *jug*, *sjever*, *ulaz linija 101 i 138*, *izlaz za linije
101,102,103,105 i 138*, *ulaz linija 102 i 105*, *ulaz linija 103*.

Sažimanje smjerova (`pickNearestStops`) uspoređuje **cijelo ime**, a ova se
imena razlikuju — pa dedupliciranje ne uhvati ništa. Kupcu je to jedno
stajalište. Prijedlog: usporediti ime do prvog razdjelnika (` - `), uz zadržanu
provjeru udaljenosti.

## C5. Kartica „Teritorijalna pripadnost" — šest redaka „Nema podataka"

Cijela kartica bez ijednog podatka. Po vlastitom pravilu projekta
(*prazno ≠ nepoznato*), ovo treba ili izostati, ili u jednoj rečenici reći
zašto je prazno.

## C6. Buka: Lday = Lden = Leve = 75,0 dB

Tri različita vremenska razreda s identičnom brojkom. Lden je po definiciji
težinski i gotovo nikad jednak Lday. Vrijedi provjeriti čita li se ista WMS
vrijednost triput.

---

# Redoslijed koji preporučam

1. **B1** — razriješiti konfiguraciju kategorija. Sve ostalo ovisi o tome.
2. **A1** — nula kao „nema podatka"; jedna izmjena, gasi dvije neistine.
3. **C1** — adresa. Najvidljivija stvar na ekranu, najmanji posao.
4. **C3** — provjeriti zimske nule (moguća regresija od DGU visina).
5. **A3, A4, C4, C5** — proturječja i ponavljanja.
6. **`PLAN-narativ-ocjene.md`** — tek nakon B1, jer se ulaz do tada mijenja.

**Ne dirati `ScienceBasedScoring` ni u jednom od ovih koraka.** B3 i B2 izgledaju
kao problemi ocjenjivanja, a jesu problemi konfiguracije i prikaza.
