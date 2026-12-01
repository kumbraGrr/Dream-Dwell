# Sedam slojeva nad tablicom `Culture` — filtar se nije primjenjivao

Dijagnoza je **dovršena i dokazana nad živim podacima**. Ovo više nije
„vjerojatno konfiguracija" — poznat je i mehanizam i popravak.

---

## Ispravak dviju mojih ranijih tvrdnji

1. U `PLAN-nalaz-zivi-ekran.md` (B1) napisao sam da „sedam **kategorija** vraća
   isti skup". Netočno: riječ je o sedam **konfiguracija jedne kategorije**.
2. U prvoj verziji ovog dokumenta napisao sam da je to **problem
   konfiguracije** i predložio gašenje šest slojeva. Netočno: konfiguracija je
   vjerojatno u redu, **kod je preskakao filtar**.

Obje pogreške dolaze iz istog: zaključivao sam iz brojki na ekranu umjesto iz
podataka. Ispod je ono što podaci stvarno kažu.

---

## Što podaci pokazuju

Iz živog odgovora `get-points` (Ilica 100), stupac vrste je **popunjen i
jednoznačan** — nema višestrukih vrijednosti u jednom polju:

| vrijednost u tablici `Culture` | redaka |
|---|---|
| GALERIJA | 31 |
| MUZEJI I ZBIRKE | 31 |
| KAZALIŠTE | 6 |
| KINEMATOGRAFI | 4 |
| KNJIŽNICA | 4 |
| CENTAR ZA KULTURU I NARODNO SVEUČILIŠTE | 3 |
| KONCERTNA DVORANA | 2 |
| **ukupno** | **81** |

Sedam vrijednosti, sedam slojeva, zbroj točno 81. Slojevi su **zamišljeni kao
filtri nad istom tablicom** i podaci ih savršeno podržavaju.

A svih sedam vraćalo je **istih 81 redaka, bajt po bajt** (provjereno
usporedbom lista, ne samo brojeva).

---

## Uzrok u kodu

`ConfigController.get-points`, uvjet koji odlučuje hoće li se filtrirati:

```csharp
if (entity.TypeValues == null ||
    (entity.TypeValues.Count == 1 && entity.TypeValues[0] == null) ||
    string.IsNullOrWhiteSpace(entity.TypeColumn) ||
    entity.OverridesGenericFclasses?.Count > 0)     // ← ovo
{
    typedPoints = tableEntities.SelectMany(x => x.Points).ToList();  // SVE
}
```

`OverridesGenericFclasses` znači *„ova konfiguracija je mjerodavna za ove fclass
vrijednosti u OPĆIM tablicama"* — izjava o **tuđim** tablicama, zbog koje se ti
retci izbacuju drugima. Nikad nije značilo „vrati sve iz moje". Bilo je
bezopasno dok je tablicu koristila jedna konfiguracija; sa sedam je postalo
ovo.

Isti uvjet stajao je **tri puta**: dvaput u `ConfigController` i jednom u
`CustomerScoreService` — pa je i **ocjena** brojala 81 umjesto 2. Zato je
„Koncertna dvorana" imala 10,0/10 i završila kao „Najizrazitija strana
lokacije" u prodanom izvještaju.

### Popravljeno

Izvučeno u `Core/Configuration/ConfigurationPointFilter.cs`, jedan izvod za
prikaz i za ocjenu. Novo pravilo: **postavljeni filtar se primjenjuje**; bez
filtra (nema `TypeValues` ili nema `TypeColumn`) vraća se sve, kao i dosad — pa
namjenske tablice s jednom konfiguracijom rade nepromijenjeno.

Dodan i zapis u log kad filtar sloj svede s ne-nula na nulu, jer je to ista
vrsta tihog kvara samo u drugom smjeru.

Poligonski putevi (`get-polygons`, ocjena nad poligonima) **nisu imali** taj
uvjet i nisu dirani.

---

## Što ti treba napraviti

### 1. Provjeri je li `TypeValues` uopće popunjen

```sql
SELECT "UserFriendlyName", "TypeColumn",
       coalesce(array_length("TypeValues", 1), 0)               AS n_values,
       coalesce(array_length("OverridesGenericFclasses", 1), 0) AS n_overrides
FROM "Configuration"
WHERE "TableName" = 'Culture'
ORDER BY "UserFriendlyName";
```

- **`n_values > 0`** → uzrok je bio isključivo kod. Ništa u bazi ne treba,
  dovoljan je deploy backenda.
- **`n_values = 0`** → uz kod treba i filtar upisati. Za to je
  `backend/Commands/fix-culture-typevalues.sql`.

### 2. Ako treba, pokreni migraciju

```bat
psql -h localhost -U postgres -d DreamDwell -v ON_ERROR_STOP=1 ^
  -f "...\Proj\backend\Commands\fix-culture-typevalues.sql"
```

Dira **samo** retke kojima je `TypeValues` prazan — ručno postavljen filtar se
ne prepisuje. Ispisuje zatečeno stanje prije izmjene, dopunjuje `TypeColumn`
ondje gdje ga nema (uzima onaj koji već rabi drugi sloj nad istom tablicom), i
ima tri provjere za koje je **dokazano da pucaju**: sloj bez `TypeColumn` obara
skriptu, sloj izvan mapiranja daje upozorenje, drugo pokretanje ne mijenja
ništa.

### 3. Očekivane brojke nakon deploya

Zbroj mora ostati 81:

```
Galerija 31 · Muzeji i zbirke 31 · Kazališta 6 · Kinematografi 4 ·
Knjižnica 4 · Centar za kulturu 3 · Koncertna dvorana 2
```

Ako svih sedam i dalje pokazuje 81 → backend nije deployan.
Ako neki pokaže 0 → vrijednost u `TypeValues` ne odgovara onoj u tablici;
provjeri `SELECT DISTINCT <TypeColumn> FROM "Culture";`

---

## Što se time popravlja samo od sebe

- **Ocjena kategorije „Kulturna i povijesna mjesta"** prestaje biti naduvana
  (81 → 2 za koncertne dvorane), pa pada s umjetnih 10,0.
- **„Koncertna dvorana" izlazi iz SWOT-a** kao Snaga — bez ijedne izmjene u
  narativu.
- **Tablica sadržaja** i tablica ocjena počinju brojati isto.

`PLAN-narativ-ocjene.md` i dalje vrijedi, ali mu je hitnost pala: dio onoga što
je ondje izgledalo kao problem izbora rečenice bio je kriv ulaz.

---

## Isti obrazac, provjeriti drugdje

- **„Javni sadržaji" postoji dvaput**, pod dvije kategorije: `4 Javne usluge`
  (2 sadržaja) i `6 Zajednica i socijalne usluge` (21). Isto ime, dvije stvari.
- **Pet konfiguracija vraća nulu**: Gradski vrt, Reciklažno dvorište,
  Policijske postaje, Skladištenje otpada, Turizam. Zbog toga „Hitne službe"
  imaju samo vatrogasce — jedan objekt i ocjenu 5,5.
- **Isti upit kao gore, ali za sve tablice**, da se vidi ima li još slojeva koji
  dijele tablicu bez filtra:

```sql
SELECT "TableName", count(*) AS slojeva,
       count(*) FILTER (WHERE coalesce(array_length("TypeValues",1),0) = 0) AS bez_filtra
FROM "Configuration"
GROUP BY "TableName"
HAVING count(*) > 1
ORDER BY bez_filtra DESC, slojeva DESC;
```

---

# POTVRĐENO ZATVORENO — 5. 9. 2026.

Upit sa samog dna ovog dokumenta („isti upit, ali za sve tablice") je konačno
pokrenut na produkciji. Odgovor:

```
TableName     konfiguracija   bez_filtra
POI_fresh            16            0
Culture               7            0
POI_polygon           5            0
```

**Nijedna konfiguracija ni na jednoj dijeljenoj tablici nema izostao filtar.**

I sama tablica `Culture`, redak po redak — sedam slojeva, `TypeColumn` je
`ustanove`, svaki ima TOČNO JEDNU i vlastitu vrijednost:

| Id | Sloj | `TypeValues` |
|---|---|---|
| 1 | Centar za kulturu i narodno sveučilište | `{CENTAR ZA KULTURU I NARODNO SVEUČILIŠTE}` |
| 2 | Galerija | `{GALERIJA}` |
| 3 | Kazališta | `{KAZALIŠTE}` |
| 4 | Kinematografi | `{KINEMATOGRAFI}` |
| 5 | Knjižnica | `{KNJIŽNICA}` |
| 6 | Koncertna dvorana | `{KONCERTNA DVORANA}` |
| 7 | Muzeji i zbirke | `{MUZEJI I ZBIRKE}` |

To se poklapa **znak za znak** s vrijednostima izmjerenim u ovom dokumentu
(GALERIJA 31, MUZEJI I ZBIRKE 31, KAZALIŠTE 6, KINEMATOGRAFI 4, KNJIŽNICA 4,
CENTAR ZA KULTURU 3, KONCERTNA DVORANA 2 — ukupno 81).

Dakle: **konfiguracija je bila ispravna cijelo vrijeme, kod je bio kriv, kod je
popravljen** (`ConfigurationPointFilter.Apply` sada primjenjuje filtar bez obzira
na `OverridesGenericFclasses`), i **filtri postoje da bi popravak imao što
primijeniti**. Kultura se broji jednom.

⚠ Zašto je ovo trebalo posebno provjeriti, iako je popravak koda star:
popravak radi samo ako filtar POSTOJI. Konfiguracija s praznim `TypeValues`
prošla bi kroz `HasTypeFilter` kao „nema filtra" i dalje vraćala cijelu tablicu —
tiho, jer se upozorenje u logu (`ConfigController.cs:411`) javlja samo kad filtar
svede rezultat na NULU, a ne kad ga nema.

Mjeri to `backend/Commands/audit-filtar-koji-ne-filtrira.sql`.

## Od tri stavke pod „Isti obrazac, provjeriti drugdje"

1. **„Javni sadržaji" dvaput** — POTVRĐENO i riješeno. Id 98 (`POI_fresh`,
   `{post_office}`, Public Services) je duplikat Id 42 („Pošte", ista tablica,
   ista kategorija) — ista pošta se brojala DVAPUT. Gasi ga
   `backend/Commands/fix-javni-sadrzaji-i-ducani.sql`. Time nestaje i drugi
   simptom: isti natpis pod dvije kategorije davao je na karti jedan redak u
   legendi, dvije boje i prekidač koji gasi pola točaka.
2. **Pet konfiguracija vraća nulu** — NIJE provjereno u ovom prolazu.
3. **Upit za sve tablice** — pokrenut, v. gore. Čisto.
