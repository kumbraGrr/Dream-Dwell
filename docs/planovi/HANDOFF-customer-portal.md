# Predaja: kupčeva stranica (DreamDwell / Mapzez)

Namijenjeno AI modelu ili razvijaču koji preuzima posao. Pročitaj cijelo prije
prve izmjene — nekoliko stvari ovdje izgleda kao propust, a nije.

**Obavezno pročitaj i:** `AGENTS.md` (tvrda pravila i zabrane) i `AI_CONTEXT.md`
(arhitektura). Kad se sudare, **AGENTS.md je jači**.

---

## 1. O čemu se radi

DreamDwell (`app.mapzez.com`) analizira lokaciju nekretnine: ocjene po
kategorijama sadržaja, dostupnost pješice i autom, buka, potres, tržišne cijene,
osunčanost. Hrvatski proizvod, zasad Zagreb.

**Tri prikaza istog proizvoda. Ne miješaj ih.**

| Prikaz | Ruta | Tko | Smije uređivati? |
|---|---|---|---|
| Interni alat | `/map`, `/manager` | mi, Keycloak prijava | da, sve |
| Podijeljena snimka | `/report/:id` | bilo tko s linkom | **ne** |
| **Kupčeva stranica** | `/analiza#t=<token>` | kupac s linkom | **ne** |

Treći je nov i predmet ove predaje.

### Razlike koje se najčešće pobrkaju

- `/report/:id` je **zamrznuta snimka**: sve brojke i geometrija spremljene su u
  trenutku dijeljenja. Link mora izgledati isto i za pola godine. Taj prikaz
  **ne** poštuje konfiguraciju sekcija (nema tokena, nema po čemu filtrirati).
- `/analiza` je **živa analiza**: kupac upiše adresu, sve se računa sada, i
  **poštuje** konfiguraciju sekcija jer token nosi prava.

---

## 2. Kako kupčeva stranica radi

```
Manager (tab „Pristupni linkovi")
   └─ izda token → link  /analiza#t=<43 znaka>

Kupac otvori link
   ├─ GET  /api/customer/session        → je li link važeći, kvota, prava
   └─ POST /api/customer/analysis       → TROŠI kvotu, vraća analysisId
        └─ svi kasniji dohvati nose  X-Customer-Token + X-Analysis-Id
```

### Token

- 32 slučajna bajta, base64url. **U bazi samo SHA-256 sažetak** — plaintext
  postoji točno jednom, u odgovoru na izdavanje.
- Ide u **fragment** URL-a, ne u query. Fragment se ne šalje serveru, pa token
  ne završi u access logovima ni u `Referer` zaglavlju.
- **Fragment se ne briše** iz adresne trake. Prva zamisao je bila očistiti ga;
  to lomi osvježavanje (F5 → „link nije važeći"), a ne dodaje sigurnost.

### Dvije brave, obje obavezne

1. **`[RequiresSection("kljuc")]`** — smije li ovaj kupac vidjeti tu sekciju.
   Presjek globalne konfiguracije (`ReportSectionSettings`) i suženja na tokenu
   (`SectionOverride`). **Presjek, nikad unija** — token ne smije dobiti više od
   onoga što je operater postavio u Manageru.
2. **`[RequiresAnalysis]`** — propusnica. `X-Analysis-Id` mora postojati,
   pripadati tom tokenu, biti mlađi od 15 min i pokrivati tražene koordinate
   (2 km). Bez toga jedna plaćena analiza postaje ključ za cijeli grad.

**Interni JWT prolazi kroz obje.** `customerTokenId == null` znači „interni
korisnik", i to nije izostanak podatka nego slučaj koji uvijek prolazi. Bez tog
izuzetka Manager sam sebi odsiječe podatke.

### Pravilo koje se ne smije preokrenuti

Endpoint dobiva `AuthenticationSchemes = "Bearer,Customer"` **samo zajedno s**
`[RequiresAnalysis]`. Provjera koja to čuva: nijedan kontroler ne smije imati
`CustomerAuth.Scheme` bez propusnice. Iznimke su samo `CustomerSessionController`
(vraća stanje tokena, ne podatke) i `CustomerAnalysisController` (izdaje
propusnicu).

---

## 3. Što je namjerno ograničeno, a izgleda kao propust

**Brava štiti samo sekcije koje imaju vlastiti izvor podataka.** Od 29 ključeva
u `src/config/reportSections.js`, otprilike 20 ima svoj endpoint (cijene, buka,
izokrone…). Ostali — `swot`, `impression`, `lifestyle_profile`,
`expert_comment`, `walkability_15min` — **izvedeni su iz ocjena** koje kupac
ionako mora dobiti. Za njih gašenje znači „ne prikazuj", ne „nedostupno je".

Nema što procuriti, ali **nemoj pretpostaviti da je SWOT osiguran**. Ako neki od
tih ključeva postane naplatna stavka, njegov izračun mora prijeći na server.

Isto vrijedi za **`map_3d`**: tlocrti dolaze iz javnog Overpassa u pregledniku,
pa gašenje sakriva prikaz ali ne i podatak. Da bi bio stvarno zaštićen, scena
mora ići preko `BuildingsController`, koji već ima bravu.

---

## 4. Gdje što živi

### Backend — `backend/WebApplication1/`

> **`WebApplication1/` sadrži ČETIRI projekta, ne jedan.** `Core/`,
> `Infrastructure/`, `Business/` i `DreamDwell.Tests/` su zasebni `.csproj`-evi
> koje `DreamDwell.csproj` izričito isključuje. Datoteka u `Infrastructure/`
> **ne vidi** `DreamDwell.*` (ovisnost ide obrnuto) i nema Web SDK implicitne
> usinge. Kod koji pripada webu ide u korijen: `Controllers/`, `Services/`,
> `Auth/`. **Ovo me već jednom srušilo — build je pao s CS0234.**

| Datoteka | Uloga |
|---|---|
| `Auth/CustomerTokenAuthentication.cs` | shema `Customer`, čita `X-Customer-Token` |
| `Auth/RequiresSectionAttribute.cs` | brava na sekcijama; više ključeva = **ILI** |
| `Auth/RequiresAnalysisAttribute.cs` | propusnica |
| `Services/Customer/CustomerSectionGate.cs` | presjek konfiguracije i tokena, keš 60 s |
| `Services/Customer/CustomerAnalysisGuard.cs` | čista pravila (udaljenost, rok) — testirano |
| `Services/Customer/CustomerTokenService.cs` | generiranje i SHA-256 |
| `Controllers/CustomerTokensController.cs` | izdavanje, **interni JWT** |
| `Controllers/CustomerSessionController.cs` | stanje linka |
| `Controllers/CustomerAnalysisController.cs` | pokretanje analize, kvota |
| `backend/Commands/add-customer-access-tokens.sql` | migracija, **ručno** |

### Frontend — `Fronted/dream-dwell/` (da, „Fronted" bez „r")

| Datoteka | Uloga |
|---|---|
| `src/components/CustomerAnalysis.js` | stranica `/analiza` |
| `src/components/CustomerResultScreen.js` | ekran s rezultatom, bez uređivanja |
| `src/utils/customerSession.js` | token, sesija, pokretanje analize |
| `src/components/CustomerTokensManager.js` | Manager tab |
| `src/config/reportSections.js` | **jedini katalog ključeva sekcija** |

### Konfiguracija

`appsettings.json`, sekcija `Customer`: `DefaultMaxAnalyses`,
`AnalysisTtlMinutes`, `MaxDistanceFromAnalysisKm`, `AnalysesPerHour`.
Granice su konfiguracija, ne kod — drugi grad ili paket mijenja vrijednost.

---

## 5. Sljedeći posao

Detaljno u **`ROADMAP-customer-portal.md`**. Redoslijed:

1. **PDF: dovršiti ili maknuti.** `AllowPdfExport` postoji kroz cijeli lanac —
   Manager, baza, odgovor sesije, prikaz — ali **iza toga nema ničega**. Kupac
   čita „PDF: uključeno" i to je neistina. Preporuka: maknuti iz prikaza dok se
   ne napravi.

2. **Filtriranje POI kategorija po retku** — najveći komad. `ScoreController` i
   `ConfigController` vraćaju sve kategorije odjednom, pa se ne mogu gasiti
   cijeli. Kategorije već nose `SemanticTags`, a frontend po njima razvrstava
   sekcije u `utils/categoryKeywordMatch.js`. **Iste oznake, ne izmišljaj nove.**
   Kategorija bez poznate oznake → `objects_in_reach`.
   Tek nakon toga otvori shemu na ta dva kontrolera.

3. **Ekran s rezultatima iz `buildReportModel`.** Kupčev ekran je četvrti
   renderer istog modela, ne nova izvedba. Ako se uhvatiš da pišeš paralelni
   izračun ocjena — stani i pitaj.

---

## 6. Kako se ovdje radi

Ovo nisu preporuke nego ono što je u ovom projektu već skupo plaćeno.

- **Jedan model, više renderera.** Sve u izvještaju ide kroz
  `buildReportModel`. Renderer ne računa. Prije toga su DOCX i PDF računali
  svoje brojke i razišli se — isti stan je u dva dokumenta imao dvije cijene.
- **Migracije su ručne.** Svaka izmjena baze ima `.sql` u `backend/Commands/`,
  idempotentnu. **Ispiši korisniku cijeli SQL u chatu**; on ga pokreće sam. EF
  automatske migracije se ne koriste.
- **Konfiguracija umjesto koda.** Nazivi, pragovi, granice i popisi idu u
  konfiguraciju — cilj je da isto radi za drugi grad s drugim podacima.
- **Negativne kategorije imaju obrnutu skalu**: 10 znači „opasnost je daleko",
  dakle dobro. Ta je inverzija dosad tiho pukla na šest mjesta.
- **Provjeravaj, ne pamti.** Brojke u testovima izračunaj; tvrdnje o kodu
  provjeri grepom. U ovoj sesiji sam dvaput napisao krivu „poznatu vrijednost"
  po sjećanju i oba puta me uhvatio izračun.
- **Dokaži da test hvata grešku.** Nakon pisanja testa privremeno pokvari kod i
  potvrdi da test padne. Test koji prolazi ne znači da radi.

---

## 7. Nedavna izmjena: jesen u prikazu sjena

Presetovi godišnjih doba na 3D karti sada su **Ljeto (21.6.), Jesen (5.11.),
Zima (21.12.), Proljeće (21.3.)**.

**Jesen namjerno NIJE na ravnodnevnici (23.9.).** Dvije ravnodnevnice imaju
praktički istu geometriju Sunca — u Zagrebu podne 21.3. daje visinu 42.9°, a
23.9. daje 43.9°. Razlika od jednog stupnja se na sjenama ne vidi, pa bi
korisnik kliknuo „Jesen", dobio istu sliku kao za „Proljeće" i zaključio da je
prikaz pokvaren.

5.11. je sredina godišnjeg doba, na pola puta do zimskog solsticija. Izmjereno u
Zagrebu u podne: **ljeto 67.6°, proljeće 42.9°, jesen 25.8°, zima 19.2°** —
četiri gumba, četiri stvarno različite slike.

Ako netko inzistira na astronomskoj ravnodnevnici, promjena je jedan redak u
`Report3DMap.js` — ali onda treba maknuti „Proljeće" da ne budu dva ista gumba.

---

## 8. Poznata ograničenja (ne popravljaj bez razgovora)

- **`FETCH_RADIUS_M = 250`** u `SolarLayer.js` je kraći od stvarnih sjena.
  Zgrada od 20 m pri Suncu na 5° baca sjenu od 229 m, zimi i preko 500 m. Zgrade
  izvan kruga ne ulaze u račun, pa osunčanost zna biti previsoka. **Trenutna
  ograda ispod prikaza to ne spominje.**
- **`CRIME_UNIT_VERIFIED = false`** — ljestvica kriminala nije potvrđena.
- **Sjene su Minkowski suma, nikad konveksni omotač.** Hull „zalije"
  unutrašnjost L, U i T tlocrta. AGENTS.md to izričito zabranjuje; ja sam to
  pravilo prekršio i popravio — nemoj ponoviti.
- **Vrijeme u izvještaju je vrijeme LOKACIJE**, ne čitatelja
  (`makeZonedDateMs`). Tvrdnje o Suncu u testovima piši preko azimuta i
  elevacije, nikad preko sata na zidu — inače padnu uz `TZ=UTC`.
