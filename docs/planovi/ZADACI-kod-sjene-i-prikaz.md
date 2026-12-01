# Zadaci ZA KOD — prijedlozi adresa, sjene i prikaz slojeva

**Za AI koji piše kod.** Pisano 5. 9. 2026.

## ⚠ PODJELA POSLA — pročitaj prije nego išta dirneš

**Konfiguraciju rješavaju vlasnik i drugi AI, u Manageru. Ti radiš SAMO kod.**

To znači, konkretno:

- **Ne mijenjaj `Configuration` ni `Categories`** — ni SQL-om, ni kroz Manager,
  ni „usput dok popravljam". Ako ti se čini da je popravak jedan redak u
  konfiguraciji — **javi to, nemoj napraviti.** Vjerojatno se u tom trenutku
  netko drugi bavi baš tim retkom.
- **Ne piši migracije.** Nijedan zadatak niže ne dodaje stupac.
- Ako nalaz ispadne konfiguracijski, tvoj je posao stao na nalazu. Zapiši ga i
  predaj.

Otvorena konfiguracijska pitanja (NISU tvoja): proturječje o buci
(`Increased_noise_levels` vs `podrucje_ugrozeno_bukom_poligoni`), „Javni
sadržaji" pod dvije kategorije, „Dućani i komercijalne građevine" vs „…
komercijalni sadržaji". Mjeri ih `backend/Commands/audit-konfiguracija-radna.sql`.

## ⚠ Trajno ograničenje

Kupčev link `https://app.mapzez.com/analiza#t=…` nosi **živi pristupni token**.
**Ne otvaraj ga** — svako pokretanje troši jednu plaćenu analizu.

## Zatečeno

- `CI=true npx react-scripts test --watchAll=false` → **765/765 zeleno**
- `npx react-scripts build` → čist
- Zadaci 1–5 iz `ZADACI-karta-ux.md` su izvedeni. Ondje su otvoreni **6 i 7** —
  oba su KOD i oba su tvoja, uz zadatak niže.

---

---

# ZADATAK 0 — Odabrani prijedlog adrese se „ne nađe" ⚠⚠ PRVO OVO

Vlasnik je prijavio: *„od kud dolaze prijedlozi u pretrazi analyse? Pošto se
izbace i ako se selektiraju nekad se ne nađu."*

**Ovo je kvar na prvom dodiru s proizvodom** — kupac odabere adresu koju mu je
aplikacija sama ponudila i dobije „adresa nije pronađena". Ide prije sjena i
prije svega ostaloga; demo direktoru se sprema ovih dana.

## Dijagnoza — dovršena, ne treba je ponavljati

Lanac je provjeren s oba kraja i **cijela vodovodna instalacija već postoji**:

| Karika | Stanje |
|---|---|
| `CustomerSuggestController` | vraća `AddressSuggestion(string Label, double Lat, double Lon)` — **koordinate su tu** |
| `AddressAutocomplete` | ima prop `onSelect`, poziva se s `{ label, lat, lon }` (redak 33–34, 131) |
| `startCustomerAnalysis` | prima `{ address, lat, lon }` i šalje sve troje (`customerSession.js:93`) |
| `CustomerAnalysisController` | `if (hasCoords)` → uzima koordinate i **preskače geokodiranje** (redak 146) |

**Jedina karika koja nedostaje:** `CustomerAnalysis.js:257` renderira
`<AddressAutocomplete>` **bez `onSelect`**. Prosljeđuje samo `onChange={setQuery}`.

Zato pri odabiru radi samo `onChange(item.label)` (`AddressAutocomplete.js:129`),
koordinate padnu na pod, a `runAnalysis` pošalje **goli niz**:

```js
const result = await startCustomerAnalysis(token, { address });   // bez lat/lon
```

## Zašto onda „NEKAD" ne nađe

Jer je `Label` doslovno Nominatimov **`display_name`**
(`CustomerSuggestController.cs:165`) — a `display_name` je **izlazni**, ne
**upitni** format. Niz poput

```
100, Ilica, Britanski trg, Črnomerec, Zagreb, Grad Zagreb, 10000, Hrvatska
```

vraća se natrag u `/search` i Nominatim ga ne razumije uvijek. Nekad da, nekad
ne — ovisno o adresi. Otud „nekad se ne nađu".

⚠ **Ne pokušavaj ovo riješiti dotjerivanjem niza** (skraćivanjem `display_name`,
micanjem poštanskog broja, regexom nad zarezima). To je pogađanje nad tuđim
formatom i puknut će na prvoj adresi koja izgleda drukčije. Koordinate su
egzaktne i već ih imaš.

## Što napraviti

1. `CustomerAnalysis.js` — proslijedi `onSelect` OBJEMA tražilicama (adresa
   analize **i** odredište putovanja; drugi `AddressAutocomplete` je oko retka
   295 i ima isti propust).
2. Zapamti `{ lat, lon }` uz upit i pošalji ih u `startCustomerAnalysis`.
3. **⚠ NAJVAŽNIJE: obriši zapamćene koordinate čim kupac RUČNO promijeni tekst.**
   Bez toga se analizira stara točka pod novim imenom — a to je gori kvar od
   ovoga koji popravljaš, jer ne pada nego **tiho laže**: izvještaj o krivoj
   adresi izgleda savršeno ispravno.
   `AddressAutocomplete` već ima `justPickedRef` za razlikovanje odabira od
   tipkanja — pogledaj ga prije nego napišeš vlastitu zastavicu (pravilo 5).
4. **Šalji I `address` I koordinate.** Backend uz `hasCoords` preskače geokoder,
   ali `RawQuery = request.Address` bilježi se svejedno — analitika pretraga
   (`Outcome`, `RawQuery`) time ostaje čitava. Ako pošalješ samo koordinate,
   gubi se podatak o tome što je kupac upisao.

## Što je već dobro i ne treba dirati

Neuspjeli pokušaj **ne troši kvotu**: `Charged = false`, `UsedAnalyses` se ne
uvećava, a zapis u `CustomerAnalysisLog` ostaje s `Outcome = "not_found"`. To je
namjerno i ispravno („Naplatiti pa ne naći adresu znači da kupac plaća našu
grešku"). Kvar dakle ne košta novac — košta povjerenje.

## Testovi

- Odabir prijedloga → `startCustomerAnalysis` je pozvan **s `lat` i `lon`**.
  *(Mutacija: makni `onSelect` — test padne. Ovo je točno zatečeno stanje.)*
- Odabir prijedloga → poziv nosi **i** `address` (radi analitike).
- **Ručna izmjena teksta nakon odabira briše koordinate** — poziv ide bez
  `lat`/`lon`, dakle natrag na geokodiranje.
  *(Mutacija: nemoj brisati — test padne. Ovaj test čuva ISTINITOST izvještaja,
  ne udobnost.)*
- Odabir u polju odredišta ne dira koordinate polja adrese i obrnuto.

---

# ZADATAK B — „Nema osunčanosti na sjeveru" gdje je ima ⚠ prioritet

## Što je vlasnik prijavio

> „imam rezultat za Gospodsku 32 da nema na sjeveru uopce osuncanosti dok u
> stvari ima"

## ⚠ PRVO: JEZGRA RAČUNA JE ISPRAVNA — provjereno mjerenjem, ne čitanjem

**Ne diraj `facadeSeesSun` ni `computeDayProfile`.** Pokrenuo sam ih izravno
(privremena `.mjs` skripta + `node`, obrisana nakon nalaza) za Zagreb
(45,81 / 15,97), sjeverno pročelje (azimut 0), **bez ijedne zgrade u sceni**:

```
21.6.  →  7,0 sunčanih sati
prvi sunčani korak   05:30, azimut  58°, elevacija 2,6°
zadnji sunčani korak 20:30, azimut 302°, elevacija 2,0°

mjesečno:  I 0,0  II 0,0  III 0,0  IV 3,0  V 5,5  VI 7,0
          VII 5,0 VIII 3,0  IX 0,0   X 0,0  XI 0,0 XII 0,0
```

To je **fizikalno točno**: sjeverno pročelje u Zagrebu vidi sunce samo od
travnja do kolovoza, rano ujutro i kasno navečer, kad sunce izlazi i zalazi
sjevernije od istoka/zapada. `facadeSeesSun` je provjeren i na rubu: 89° prolazi,
90° ne. Pozivatelji su također ispravni — `SunExposurePanel` prosljeđuje
`subject.id` kao `excludeId` i `facadeAz` kao orijentaciju, kako i piše u
komentarima.

**Ako počneš od pretpostavke da je matematika kriva, potrošit ćeš sesiju.**

## Gdje uzrok JEST — dvije konkretne sumnje

Sav sjeverni sunčani prozor leži na **elevaciji 2–6°**. Duljina sjene je ondje
`visina / tan(elevacije)`; pri 2,6° to je **22× visina zgrade** — zgrada od 10 m
baca 220 m sjene. U gradu je to praktički uvijek nešto. Nula je dakle
matematički ispravna, ali počiva na dva mjesta gdje je model najslabiji:

### 1. Zadana visina 10 m ⚠ najvjerojatniji uzrok

`utils/osmBuildings.js`: visina je `height` → `building:levels` × 3 →
**default 10 m** (v. `AGENTS.md`). Obiteljska kuća od 4 m tako dobiva 10 m, a
pri 2,6° elevacije to je razlika između 88 m i 220 m sjene. Pogreška je
**sustavna i uvijek u smjeru previše sjene**, i najjača baš ondje gdje sjeverno
pročelje dobiva svoje jedine sate.

→ **Prvi korak: prebroji koliko zgrada oko Gospodske 32 nema ni `height` ni
`building:levels`.** Ako ih je mnogo, uzrok je nađen i dalje ne treba tražiti.

### 2. `DAY_ELEVATION = 0.8°` (`solarMath.js:99`)

Sve iznad 0,8° broji se kao dan. Pri 1–2° sunce je kroz punu debljinu atmosfere,
iza brda i iza svega — a model ga tretira kao ravnopravan sunčani korak koji
onda uredno „padne u sjenu" od prve prepreke.

## Što napraviti

1. **Izmjeri točku 1.** Ako je uzrok ondje, popravak je u `osmBuildings.js`:
   zgrada bez podataka o visini ne smije tiho dobiti 10 m kao da je izmjerena.
   Označi je kao **nepoznatu visinu** i neka se to vidi u ispisu.
2. **Nula mora reći ZAŠTO je nula.** Danas piše „0,0 h" i kupac to čita kao
   „nikad sunca". Za sjeverno pročelje istina je: *„sunce dopire samo pri vrlo
   niskom kutu (ispod 6°), a takvu zraku zakloni gotovo svaka prepreka."*
   Ovo je isti razred problema koji je već riješen za prizemlje — pročitaj
   dugačak komentar uz `topFloorMonthly` u `SunExposurePanel.js` i **postupi
   isto**: nula ostaje (ona JEST mjerenje), ali dolazi s objašnjenjem.
3. Razmisli o odvojenom prikazu **sati pri niskom suncu** — brojka koja se ne
   miješa s upotrebljivom osunčanošću, ali ne tvrdi da je nema.

⚠ Nemoj „popraviti" tako da spustiš prag ili ublažiš `facadeSeesSun` dok brojka
ne izgleda bolje. Time se gubi jedino što ovaj modul ima — da je provjerljiv.

## Testovi

- Sjeverno pročelje, bez zgrada, lipanj → **više od 0** sunčanih sati.
  *(Mutacija: promijeni `facadeSeesSun` na `< 45` — test padne. Ovaj test čuva
  fiziku, ne izgled.)*
- Nula na sjevernom pročelju **nikad se ne ispisuje bez objašnjenja**.
- Zgrada bez `height` i bez `building:levels` je označena kao nepoznata visina,
  ne kao zgrada od 10 m.

---

# ZADATAK C2 (dio) — popis slojeva podbraja spojene retke

Puni nalaz je **ZADATAK 7 u `ZADACI-karta-ux.md`** — pročitaj ga ondje, ovdje je
samo dio koji je sigurno KOD i koji ne čeka nijednu konfiguracijsku odluku.

Isti sadržaj u OSM-u legitimno postoji i kao čvor i kao tlocrt zgrade:

```
"Bankomat ili banka"  {POI_fresh, POI_polygon}
"Pošte"               {POI_fresh, POI_polygon}
"Restorani i kafići"  {POI_fresh, POI_polygon}
```

To **nije kvar konfiguracije** i ne čeka nikoga. Ali `legend`
(`ReadOnlyMap.js`) sažima po natpisu:

```js
if (!label || count === 0 || seen.has(label)) return;
```

pa brojka desno pokazuje **samo prvu konfiguraciju**, dok se crtaju obje. Popis
kaže „12", na karti je 20 točaka.

**Popravak: kad dvije grupe daju jedan redak, brojka mora biti ZBROJ.**

⚠ Ne rješavaj to tako da prestaneš sažimati — dva retka s istim imenom su gori
od jedne krive brojke. I ne diraj slučaj „isti natpis, RAZLIČITA kategorija"
(„Javni sadržaji"): ondje se čeka konfiguracijska odluka je li to uopće smjelo
nastati.

## Testovi

- Dvije grupe, isti natpis, isti `categoryId` → jedan redak, brojka je zbroj.
  *(Mutacija: vrati `count` prve grupe — test padne.)*
- Postojeći testovi „ugašena kategorija ostaje u popisu" i „Sakrij sve isprazni
  sadržaje" NE SMIJU se obrisati da bi novi izračun prošao.

---

## Nasljeđena pravila

1. **„Ocjenjuje se nad svime, prikazuje filtrirano."** Prekidači i oblačići su
   PRIKAZ — ne smiju dirati ocjenu ni brojke u tablici.
2. **„Jedan model, više renderera."**
3. **„Prazno ≠ nepoznato."** ZADATAK B je upravo ovo: nula jest mjerenje, ali
   mora doći s objašnjenjem.
4. **Test se mora dokazati mutacijom**, i u komentaru mora pisati čime.
   ⚠ Kod `useMemo`-a mutacija mora obuhvatiti I LISTU OVISNOSTI — izmjena samo
   tijela ne obori test ako se memo nikad ne preračuna. Ta je zamka već jednom
   propustila pokvaren kod kroz zeleni test (v. komentar uz test „gašenje pojasa
   NE mijenja granice kretanja").
5. **Ne piši novi helper prije nego provjeriš postoji li** (`grep` po `utils/`).
6. **Frontend uvijek cijeli paket:**
   ```
   CI=true npx react-scripts test --watchAll=false
   npx react-scripts build
   ```
   Nikad goli `npx jest` — Babel konfiguraciju drži CRA.
7. **Zeleni testovi nisu dokaz.** Za ZADATAK B pogledaj stvarnu adresu, ne samo
   test.
