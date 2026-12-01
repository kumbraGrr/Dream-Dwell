# Zadaća: „bitno mi je / nije mi bitno" na kupčevoj analizi

Odgovor na pitanje „ima li to smisla" je **da, ali ne kao način da ocjena
naraste** — i dvije stvari u prijedlogu treba ispraviti prije nego se gradi.

Sve brojke su izmjerene pokretanjem produkcijskog koda
(`ScienceBasedScoring`) nad tvojim `Categories`, uz pretpostavljeni okoliš.

---

## 1. Dvije ispravke prije svega

### 1a. „Dijelimo s 0,5" je množenje s 2

Dijeljenje s 0,5 udvostručuje težinu. Kategorija koju kupac označi kao
nebitnu postala bi mu **najvažnija na cijeloj analizi**. Izmjereno:

| shema | ocjena |
|---|---|
| bez prioriteta | 4,31 |
| nebitno ×0,5 *(namjera)* | 4,44 |
| nebitno ÷0,5 = ×2 *(kako je zapisano)* | **4,17** ← obrnuto |

Množi s 0,5, ne dijeli.

### 1b. Množitelji su RELATIVNI — „sve bitno" znači „ništa bitno"

Ocjena je ponderirani prosjek i normalizira se ukupnom težinom. Kupac koji
označi svih dvadeset kategorija kao bitne dobiva **identičnu ocjenu** kao onaj
koji nije označio ništa:

```
bez prioriteta              4,31
sve označeno kao bitno      4,31   ← isto
```

To nije kvar nego svojstvo prosjeka, ali sučelje mora spriječiti da kupac
gubi vrijeme na potez koji ne radi ništa.

---

## 2. Glavni nalaz: ovo NIJE poluga za višu ocjenu

Ovo je najvažnije za očekivanja, i mjerenje je jednoznačno.

Profil „obitelj" (bitno: obrazovanje, parkovi, zdravstvo, rekreacija;
nebitno: noćni život, turizam, smještaj, kafići, povijesna mjesta):

| shema | pomak ocjene |
|---|---|
| ×1,5 / ×0,5 | **+0,13** |
| ×2 / ×0,5 | +0,17 |
| ×3 / ×0,33 | +0,23 |
| ×5 / ×0,1 | +0,30 |

Profil „mladi profesionalci": **+0,00**.

I još jasnije — nakon `tune-scoring-config.sql`, isti profil daje **−0,04**
uz ×5/×0,1. Pomak zna biti **negativan**.

**Zašto:** težina ne mijenja ocjenu kategorije, nego njezin UDIO u prosjeku.
Ako kupcu je obrazovanje bitno, a na toj adresi je slabo, pojačavanje
obrazovanja **spušta** njegovu osobnu ocjenu. To je ispravno ponašanje —
„bitno mi je i ovdje je loše" mora spustiti ocjenu — ali znači da značajka
odgovara na drugo pitanje nego što se očekuje.

> Ovo nije značajka „bolja ocjena". Ovo je značajka **„ocjena za mene"**, i
> ona smije biti niža od neutralne.

Ako se od nje očekuje da brojke narastu, bit će razočaranje: kupac prebaci
deset prekidača i gleda kako se ocjena pomakne za desetinku.

---

## 3. Mehanizam već postoji — i namjerno je isključen za kupca

`CategoryImportance` je ugrađen kroz cijeli lanac i ima test
(`ScienceBasedScoringTests.ComputeTotalScore_AppliesUserCategoryImportanceToWeights`).

Ali `CustomerScoreService.cs:83` ga izrijekom NE šalje:

```csharp
// • importance su klizači internog analitičara na karti. Kupac ne
//   smije podešavati krivulju ocjene koju kupuje (PLAN 2c). Kupčeva
//   ocjena jednaka je ocjeni s karte dok analitičar nije dirao
//   klizače — svjesno prihvaćena posljedica.
```

**Postoji ranija izričita odluka protiv upravo ovoga.** Razlog je dobar:
izvještaj se prodaje kao procjena lokacije, a ocjena koju kupac sam podešava
je ocjena koju može napuhati — i onda je proslijediti dalje kao da je naša.

Ti tu odluku smiješ promijeniti, ali ona se mora promijeniti **svjesno**, a
ne tako da netko makne `null` iz te datoteke.

### Način koji čuva oboje

Ne mijenjati prodanu ocjenu, nego dodati drugu pokraj nje:

| | što je | tko je vidi |
|---|---|---|
| **Ocjena lokacije** | neutralna, kakva je danas | u izvještaju, u DOCX-u, u PDF-u |
| **Ocjena za tebe** | s primijenjenim prioritetima | samo na ekranu, uz prekidače |

Pravila koja iz toga slijede:

- prodani dokument (DOCX/PDF/`/report/:id`) nosi **neutralnu** ocjenu; ona je
  ono što smo izmjerili i za što odgovaramo
- osobna ocjena stoji **uz** neutralnu, nikad umjesto nje, i uvijek s
  oznakom „prema tvojim prioritetima"
- kad su prioriteti prazni, obje su brojke iste i druga se ne prikazuje

---

## 4. Preporučene brojke

Množitelj ide u `CategoryImportance` (`Dictionary<int,double>`),
`ComputeTotalScore` ga primjenjuje na težinu, a `Math.Clamp(m, 0.1, 10.0)`
ograničava raspon.

| izbor | množitelj | zašto |
|---|---|---|
| **bitno mi je** | **2,0** | jasan pomak, a ne izobličuje |
| neutralno *(zadano)* | 1,0 | ne šalje se |
| **nije mi bitno** | **0,5** | ne isključuje, samo utišava |

Zašto ne ×1,5: premalen je (+0,13 na profilu s deset prekidača). Zašto ne
×5: pomak raste jedva primjetno (+0,30), a raspon 50:1 znači da tri prekidača
odlučuju o cijeloj ocjeni.

**Razmisli i o trećoj opciji: „ovo me ne zanima" = potpuno isključi.**
Semantički je poštenija od utišavanja („ne broji mi noćni život uopće") i
mjerljivo jača (4,52 naspram 4,44). Izvodi se preko `IncludeInTotals`, ne
preko množitelja.

### Ograde koje moraju postojati

- **najviše 5 kategorija „bitno"** — inače je to isto što i ništa (v. 1b), a
  sučelje treba to reći kad kupac dođe do granice
- **barem 5 kategorija mora ostati u ocjeni** — ako kupac isključi gotovo sve,
  jedna loša kategorija odlučuje o cijeloj ocjeni
- **negativne kategorije (rizici) se NE mogu utišati.** Buka, klizišta,
  otpad — nitko ne smije isključiti rizik iz procjene koju onda proslijedi
  dalje. To je granica koja ne ovisi o ukusu.

---

## 5. Što treba napraviti

### B1. Backend — propusnica za prioritete

`CustomerScoreService.BuildRequestAsync` prima prioritete i stavlja ih u
`CategoryImportance`. Zamijeni komentar na liniji 83 objašnjenjem NOVE odluke
— ne briši ga bez traga, jer bilježi zašto je prije bilo drukčije.

Provjeri i uvaži:

- vrijednosti se **validiraju na poslužitelju**, ne samo u sučelju: dopušteno
  je `{0.5, 1.0, 2.0}` i ništa drugo. Bez toga kupac može poslati `10.0` za
  svaku kategoriju koja mu odgovara.
- rizične kategorije (`IsNegative`) se **odbacuju iz ulaza** prije primjene.
- **neutralna ocjena se računa i sprema uvijek**, bez obzira na prioritete.

### B2. Sprema li se, i gdje

Prioriteti su izbor kupca, ne svojstvo lokacije. Ako se spremaju uz analizu,
dva otvaranja istog linka daju dvije ocjene — a link se dijeli. Preporuka:
**drži ih u stanju ekrana, ne u zapisu analize.** Ako ih treba pamtiti,
onda uz kupca, ne uz analizu, i uvijek uz neutralnu ocjenu u istom zapisu.

### B3. Sučelje

Prekidači idu **uz tablicu ocjena**, gdje kupac već gleda kategorije — ne u
zaseban čarobnjak prije analize. Kupac tada vidi ocjenu kategorije i odmah
može reći koliko mu je važna.

Uz svaki pomak prikaži obje brojke i razliku, s objašnjenjem smjera:

> Ocjena lokacije **6,4** · za tebe **6,1**
> Niža je jer ti je obrazovanje bitno, a na ovoj adresi je ocijenjeno 4,0.

**Ta rečenica je cijela vrijednost značajke.** Bez nje kupac vidi da mu je
ocjena pala i zaključi da je nešto pokvario.

### B4. Ono što doista mijenja doživljaj

Pomak brojke je malen i to se neće promijeniti — prosjek preko dvadesetak
stavaka po prirodi ne reagira jako na promjenu težine nekolicine.

Zato prioriteti trebaju mijenjati **poredak i naglasak**, ne samo brojku:

- „Prednosti" i „Nedostaci" **prvo prikazuju ono što je kupcu bitno**
- SWOT Snage/Slabosti se biraju iz označenih kategorija
- tablica ocjena se sortira po prioritetu, ne po ocjeni
- „Za koga je ova lokacija" se uspoređuje s onim što je kupac označio

To kupac primijeti odmah, i to je pošteno: ništa se ne izmišlja, samo se
naglašava ono što je sam rekao da mu je važno.

---

## 6. Redoslijed

1. `tune-scoring-config.sql` — zasićenja i pokvaren pad
2. `restructure-categories.sql` — dvojnici i razdvajanje
3. odsutne kategorije (`PLAN-ocjena-odsutnih-kategorija.md`)
4. **tek onda** prioriteti

Prioriteti dolaze zadnji jer podešavaju **udjele** — a udjeli nemaju smisla
dok su same ocjene kategorija krive. Podešavati prioritete nad ocjenama u
kojima jedna tržnica daje 2,80 znači fino podešavati krivi broj.

---

## Kako provjeriti da radi

- kupac koji označi **sve** kao bitno dobiva **istu** ocjenu kao bez oznaka —
  i sučelje mu to kaže prije nego potroši vrijeme
- kupac koji označi bitnom kategoriju koja je na toj adresi loša dobiva
  **nižu** osobnu ocjenu, i uz nju piše zašto
- prodani DOCX i PDF nose **neutralnu** ocjenu, bez obzira na prekidače
- poslužitelj odbija množitelj koji nije `0,5`, `1,0` ili `2,0`
- rizične kategorije se ne daju utišati

I kao i dosad: zeleni testovi nisu dokaz. Uzmi pet adresa koje poznaješ,
postavi prioritete kao stvaran kupac i pogledaj mijenja li se poredak tih pet
onako kako očekuješ.
