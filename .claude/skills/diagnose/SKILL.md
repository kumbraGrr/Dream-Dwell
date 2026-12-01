---
name: diagnose
description: Disciplined debugging workflow for DreamDwell — the order to check things in, and how to avoid burning a session on the wrong cause. Use when something "doesn't work", when a fix didn't take effect, when an error message points at the database or infrastructure, or when two or three attempts have already failed. Also for "ne radi", "i dalje isto", "probao sam ali", "zašto se ne mijenja".
---

# Disciplinirana dijagnoza

Ovaj projekt ima nekoliko načina da te pošalje u krivom smjeru. Redoslijed niže
nije birokracija — svaki korak je jednom pojeo sate.

## Redoslijed

**1. Je li promjena uopće deployana?**

Dvaput u jednoj sesiji „ne radi" je značilo „container vrti staru sliku".
Provjera traje 20 sekundi — vidi skill `verify-deploy`.

**2. Gledaš li svjež izvještaj ili zamrznuti snapshot?**

Dijeljeni link čuva `scoreDataJson` iz trenutka dijeljenja. Popravak generatora
ga **ne dira**. Otvaranje starog `/report/<id>` nije test.

**3. Gleda li backend bazu koju misliš?**

```bash
docker exec production_backend printenv ConnectionStrings__DreamDwellDatabase
```

Migracija primijenjena na krivu bazu izgleda identično kao migracija koja nije
prošla.

**4. Je li migracija stvarno prošla?**

`backend/Commands/check-marketprice-migrations.sql` ispisuje očekivano pokraj
stvarnog. `RAISE NOTICE` na kraju tuđe skripte nije dokaz.

**5. Tek sada** čitaj logove i debugiraj.

## Poruka o grešci nije uvijek istina o uzroku

`42703: column mp."GeocodePrecision" does not exist` **ne znači nužno da stupca
nema.** CTE koji ne projicira stupac, a vanjski `SELECT` ga referencira, daje
identičnu poruku.

Jedna sesija je potrošena na migracije, pgAdmin provjere i uspoređivanje baza
dok je uzrok bio alias u vlastitom upitu. Pravilo: **prije nego posumnjaš u
infrastrukturu, pročitaj svoj zadnji diff.**

Slično:
- `Invalid cast from 'System.DateTime' to 'System.DateOnly'` → tip u DTO-u, ne baza.
- `getaddrinfo failed` na `host.docker.internal` → to ime se razrješava samo
  unutar containera; u pgAdminu ide `localhost`.

## Kad dva pokušaja ne uspiju, stani i preformuliraj

Ako si dvaput pokušao i nije prošlo, treći pokušaj iste vrste vjerojatno neće ni
on. Umjesto toga:

1. Napiši u jednoj rečenici **što točno tvrdiš da je uzrok**.
2. Napiši **koja bi opažanja tu tvrdnju oborila**.
3. Provjeri baš to, najjeftinijim mogućim testom.

Ako ne možeš formulirati što bi tvrdnju oborilo, još ne dijagnosticiraš — nagađaš.

## Reci što radiš

Korisnik je usred jedne sesije morao pitati „objasni mi što radiš" jer se
dijagnoza vrtjela u krug bez objašnjenja. To je bio ispravan prigovor.

- Prije duljeg niza koraka: jednom rečenicom reci hipotezu i kako je provjeravaš.
- Kad promijeniš smjer: reci da mijenjaš smjer i zašto.
- Ne prijavljuj uspjeh koji nisi vidio. „Trebalo bi raditi" nije rezultat.

## Provjeravaj široko, ne usko

Kad nađeš grešku određenog **oblika**, pretpostavi da postoji još primjeraka.
Obrnuta skala rizika popravljena je šest puta jer je svaki popravak bio lokalan.

```bash
# nakon popravka — potraži isti oblik svugdje
grep -rn "score >= \|score > \|?? 0) >" --include=*.js src/
```

Popravak bez takvog pretraživanja je pola posla.

## Alati u ograničenom okruženju

`react-scripts build`, puni `jest` i `dotnet` ponekad nisu dostupni. Tada:

- `node --check` za sintaksu,
- Babel parse za cijelo stablo,
- mali Node harness koji uvozi modul i provjeri ponašanje.

To je slabija provjera od pravog builda i **treba to reći**, a ne prešutjeti.
Nikad ne tvrdi da je nešto testirano ako nije.

## Prije nego kažeš da je gotovo

- Jesi li vidio ispravan izlaz vlastitim očima, ili pretpostavljaš?
- Jesi li potražio isti oblik greške drugdje?
- Jesi li ažurirao `AI_CONTEXT.md` ako se promijenilo pravilo?
- Postoji li test koji bi ovaj bug uhvatio da se vrati?

## Prenosivost kao uzrok

Kad nešto radi u Zagrebu, a ne radi drugdje — prije nego posumnjaš u logiku,
provjeri je li u pitanju zakucana pretpostavka:

- ime tablice ili regex na hrvatsko ime,
- hrvatska ključna riječ u prepoznavanju kategorije,
- koordinata centra grada,
- administrativna razina koja ondje ne postoji,
- sloj kojeg taj grad jednostavno nema.

Popis poznatog duga je u skillu `config-over-code`. Popravak gotovo nikad nije
nova grana po gradu — nego premještanje vrijednosti u konfiguraciju.
