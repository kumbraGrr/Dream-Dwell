# GTFS i OTP graf — osvježavanje

## Prvo pravilo

**OTP se pokreće s `--load --serve`. On čita samo `graph.obj` i ignorira .zip
datoteke u mapi.** Ubaciti novi GTFS i restartati kontejner ne mijenja ništa.
Graf se mora izgraditi zasebno (`--build --save`).

Ovo je najčešća zamka i izgleda točno kao „osvježio sam podatke, a i dalje ne
radi".

## Drugo pravilo: ne vjeruj `feed_end_date`

Feed može tvrditi da vrijedi godinama, a stvarno prestati vozit za mjesec dana.

Stvarni slučaj, kolovoz 2026.:

```
ZET zet-gtfs.zip
  feed_info.feed_end_date  = 20301231     ← deklaracija
  calendar.txt             = svi dani 0   ← nijedan tjedni uzorak
  calendar_dates.txt       = 20260409 → 20260614
  putovanja danas          = 0            ← stvarnost
```

ZET je stao **14. lipnja**, a feed je tvrdio da vrijedi do **2030.** Nijedna
provjera isteka koja gleda `feed_end_date` to ne bi uhvatila.

Zato mjerimo **horizont**: zadnji datum za koji postoji barem jedno putovanje.

```bash
python3 backend/Scripts/gtfs/check-gtfs-horizon.py data/otp/*.zip
```

Izlazni kodovi: `0` ok · `1` manje od 30 dana · `2` danas ne vozi ništa · `3` greška.

## Što je čije

| Ruta | Servis | Podaci | GTFS pomaže? |
|---|---|---|---|
| Pješice | Valhalla | OSM PBF | **ne** |
| Auto | TomTom | vanjski API | ne |
| Javni prijevoz, vlak | OTP | GTFS + OSM | da |

Pješačke dionice *unutar* JPP itinerere dolaze iz OTP-a. Kad nema nijedne
itinerere jer je GTFS mrtav, nestanu i one — pa izgleda kao da je pješačko
routiranje u kvaru, a nije.

```bash
# 1. Nabavi izravni ZET link s https://www.zet.hr/odredbe/datoteke-u-gtfs-formatu/669
export ZET_GTFS_URL='...'

# 2. Preuzmi i provjeri, bez gradnje
./backend/Scripts/gtfs/refresh-otp.sh --dry-run

# 3. Puni prolaz: preuzmi → provjeri → izgradi → zamijeni → restartaj
./backend/Scripts/gtfs/refresh-otp.sh

# uz osvježenu OSM podlogu (dulje):
./backend/Scripts/gtfs/refresh-otp.sh --with-osm
```

Skripta gradi u `data/otp-staging/` i dira `graph.obj` tek kad novi uspješno
nastane. Prethodni ostaje kao `graph.obj.bak-<datum>`; povratak je jedan `mv`.

Odustaje ako: preuzeta datoteka nije zip, feed danas ne vozi, gradnja padne,
ili je novi graf manji od pola staroga (znak da je prijevoznik ispao).

### Ako nešto pođe po zlu

```bash
ls -la data/otp/graph.obj.bak-*
mv data/otp/graph.obj.bak-20260811-143000 data/otp/graph.obj
docker compose -f docker-compose.mapzez.yml up -d --force-recreate opentripplanner
```

## Pokretanje

```bash
cd backend/Scripts/gtfs

./refresh-otp.sh --check      # preuzmi i provjeri, NIŠTA ne mijenja
./refresh-otp.sh              # cijeli lanac: preuzmi → provjeri → izgradi → zamijeni → restartaj
./refresh-otp.sh --with-osm   # uz osvježenu OSM podlogu (~200 MB, dulja gradnja)
```

Adrese su u **`gtfs-sources.conf`** — to je jedina datoteka koju mijenjaš kad
neki link prestane raditi.

Svako pokretanje piše cijeli trag u `logs/refresh-<datum>.log`. Kad nešto pukne,
skripta ispiše što, gdje je log i koju datoteku prepraviti.

Nije periodično. Pokreneš kad primijetiš da rute ne rade, ili kad ti se prohtije
provjeriti — `--check` traje minutu i ne dira ništa.

### Kad padne

| Poruka | Što napraviti |
|---|---|
| `ime hosta se ne može razriješiti` | krivo upisana adresa u konfiguraciji |
| `poslužitelj vratio HTTP 404` | link se promijenio — uzmi novi s https://zet.hr/gtfs2 |
| `preuzeta datoteka nije valjan GTFS` | adresa vraća HTML stranicu umjesto zipa |
| `feed danas ne vozi nijedno putovanje` | prijevoznik nije objavio novi red vožnje; radni graf je netaknut |
| `novi graf manji od pola staroga` | prijevoznik ispao pri gradnji — pogledaj log prije nego išta zamijeniš |
| `proxy je odbio vezu` | host nema slobodan izlaz prema internetu |
| `no transit nor OSM data available` | Docker nije vidio staging mapu — vidi „Git Bash na Windowsu" |

### Git Bash na Windowsu

Docker Desktop ne razumije MSYS putanju `/c/Users/...`; mount se napravi u
prazno, kontejner ne vidi nijednu datoteku, a OTP javi **„Unable to build graph,
no transit nor OSM data available"** — poruka koja zvuči kao da su podaci loši,
a zapravo ih Docker nikad nije ni dobio.

Skripta to rješava sama: prepozna MSYS, pretvori putanju kroz `cygpath -m` i
postavi `MSYS_NO_PATHCONV=1` da Git Bash ne prepravi putanju *unutar*
kontejnera. Prije gradnje ispiše mount i sadržaj staging mape, pa se odmah vidi
je li Docker dobio ono što treba.

Ako i dalje puca s praznim popisom datoteka, provjeri da je disk dijeljen s
Dockerom: **Docker Desktop → Settings → Resources → File sharing**.

### Ako zamjena prođe, a OTP ne radi

```bash
ls -la data/otp/graph.obj.bak-*
mv data/otp/graph.obj.bak-20260811-143000 data/otp/graph.obj
docker compose -f docker-compose.mapzez.yml up -d --force-recreate opentripplanner
```

## Prenosivost

Sve što je vezano uz Zagreb je u `gtfs-sources.conf`. Skripta i provjera
horizonta ne znaju ništa o Zagrebu — drugi grad mijenja samo konfiguraciju.

Skripta uvijek provjerava je li preuzeto **stvarno zip sa `stops.txt`**, jer
poslužitelj koji vrati HTML stranicu s greškom inače prođe kao „uspješno
preuzeto", a graf se sagradi bez tog prijevoznika — tiho i neprimjetno.

## Izvori feedova

| Prijevoznik | Gdje |
|---|---|
| ZET | `https://zet.hr/gtfs-scheduled/latest` — stabilan „latest". Popis verzija: https://zet.hr/gtfs2 |
| HŽPP | `https://www.hzpp.hr/Media/Default/GTFS/GTFS_files.zip` — stabilan URL, osvježava se dnevno u 01:00 |
| HŽPP (alternativa) | [data.gov.hr](https://data.gov.hr/ckan/dataset/vozni-red-h-putni-kog-prijevoza-u-gtfs-obliku) |
| OSM | [Geofabrik — Hrvatska](https://download.geofabrik.de/europe/croatia-latest.osm.pbf) |
