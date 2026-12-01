---
name: verify-deploy
description: Guide for verifying that a DreamDwell change actually reached production before debugging it. Use when a fix "doesn't work" in the app, when checking whether the backend or frontend was rebuilt, when a shared report link looks unchanged, or before starting to diagnose a reported bug. Also for "ne radi na produkciji", "je li se deployalo", "i dalje ne vidim promjenu", "report i dalje isti".
---

# Provjeri je li deploy prošao — prije nego dijagnosticiraš

Dvaput u jednoj sesiji promjena je proglašena „ne radi", a pravi odgovor je bio
da container još vrti prethodni build. Provjera traje 20 sekundi; dijagnoza
krivog uzroka traje sat vremena.

**Uvijek prvo ovo, pa tek onda debug.**

## Backend

```bash
# Deployan uopće? Mora biti 401 (FallbackPolicy + [Authorize]), ne JSON.
curl -s -o /dev/null -w '%{http_code}\n' \
  https://app.mapzez.com/api/MarketPrice/stats-by-opcina

# Najnoviji? stats-overall je NOVA ruta — 404 ili prazno znači stara slika.
curl -s https://app.mapzez.com/api/MarketPrice/stats-overall?propertyType=stan
```

Anoniman **200 s JSON-om** = stara slika (prije zatvaranja endpointa).
Odgovor **bez `medianPricePerM2`** = stara slika (prije percentila).

Rebuild eksplicitno — compose će rado iskoristiti keširanu sliku:

```bash
docker compose -f docker-compose.mapzez.yml build --no-cache backend && \
docker compose -f docker-compose.mapzez.yml up -d backend
```

## Frontend

Promjene u `Fronted/dream-dwell/src` **ne postoje** dok se slika ne rebuilda.

```bash
docker compose -f docker-compose.mapzez.yml build --no-cache frontend && \
docker compose -f docker-compose.mapzez.yml up -d frontend
```

Zatim hard refresh u pregledniku (Ctrl+Shift+R) — servirani JS je keširan.

## Dijeljeni izvještaj je zamrznuti snapshot

`scoreDataJson` se sprema u trenutku dijeljenja. **Popravak generatora ne mijenja
već podijeljeni link.** Ako testiraš promjenu izvještaja:

1. rebuild frontenda,
2. otvori aplikaciju, pokreni analizu,
3. generiraj **novi** izvještaj / novi link.

Otvaranje starog `/report/<id>` i zaključak „nije popravljeno" je pogrešan test.

## Env na produkcijskom hostu

Koristi se **`.env`** u korijenu projekta; compose ga pokupi sam.
**Ne** prosljeđuj `--env-file .env.mapzez` — to ime je iz starijih bilješki i
pogrešno je.

```bash
docker compose -f docker-compose.mapzez.yml up -d
```

## Koju bazu backend zapravo gleda

```bash
docker exec production_backend printenv ConnectionStrings__DreamDwellDatabase
```

Migracija primijenjena na krivu bazu izgleda točno kao migracija koja nije
prošla. Postgres radi na hostu, ne u composeu; `host.docker.internal` se
razrješava **samo unutar containera** — u pgAdminu koristi `localhost`.

## Redoslijed kad nešto „ne radi"

1. Je li deployano? (gore)
2. Gledaš li svjež izvještaj ili stari snapshot?
3. Gleda li backend pravu bazu?
4. Je li migracija stvarno prošla? (`check-marketprice-migrations.sql`)
5. **Tek sada** čitaj logove i debugiraj.

Preskakanje koraka 1–4 je najskuplja navika u ovom projektu.

## Prenosivost

`curl` provjere gore su vezane uz `app.mapzez.com`. Kad se pojavi druga
instalacija, provjeravaj **njezin** host — a ne zaboravi da su i podaci drugi:
endpoint koji ovdje vraća 59 oglasa ondje legitimno može vratiti nula. Prazan
odgovor nije nužno pokvaren deploy.
