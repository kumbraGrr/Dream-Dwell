# Agent skillovi — DreamDwell / Mapzez

Vodiči za AI agente koji rade na ovom projektu. Svaki je obična markdown
datoteka s YAML zaglavljem, pa ih čita bilo koji alat — Claude, GLM, Cursor,
Copilot — i bez posebne podrške za „skillove".

Opći kontekst projekta je u **[`AI_CONTEXT.md`](../AI_CONTEXT.md)** — pročitaj
njega prvo. Skillovi su dublji zaron u pojedina područja.

## Po području rada

| Skill | Kad ga koristiti |
|---|---|
| [`report-change`](report-change/SKILL.md) | Bilo kakva promjena u izvještaju (DOCX / PDF / web link) |
| [`scoring`](scoring/SKILL.md) | Ocjena lokacije — formula, težine, hex vs api, percentili |
| [`market-price`](market-price/SKILL.md) | Cijene €/m², lanac razina, preciznost geokodiranja |
| [`config-over-code`](config-over-code/SKILL.md) | Novi sloj, sloj vraća krivo, prije hardkodiranja bilo čega |
| [`frontend`](frontend/SKILL.md) | React: API pozivi, labeli, i18n, Manager tab, karta, CSS |
| [`backend`](backend/SKILL.md) | .NET: endpointi, autorizacija, Serilog, PostGIS, performanse |
| [`sql-migration`](sql-migration/SKILL.md) | Pisanje i provjera SQL migracija u `backend/Commands` |
| [`verify-deploy`](verify-deploy/SKILL.md) | Prije dijagnoze bilo kojeg „ne radi na produkciji" |
| [`diagnose`](diagnose/SKILL.md) | Kad nešto ne radi, a prva dva pokušaja nisu uspjela |

## Načelo koje prolazi kroz sve

**Konfiguracija umjesto koda — zbog prenosivosti.**

Isti sustav mora raditi za drugi grad, županiju i državu, gdje su drugačiji
podaci, drugačija imena tablica i kategorija, i drugačija administrativna
podjela. Sve što varira ide u `Configuration` / `Categories` ili vlastitu
konfiguracijsku tablicu, uredivo kroz Manager — ne u granu u `.js` ili `.cs`.

Test prije nego išta zakucaš: *„Što se dogodi kad netko učita Split, Graz ili
Ljubljanu?"* Ako odgovor nije „radi isto" ili „taj se dio uredno izostavi", ide
u konfiguraciju. Puni popis obrazaca i poznatog duga je u
[`config-over-code`](config-over-code/SKILL.md).

## Predložen redoslijed za novog agenta

1. `AI_CONTEXT.md` — cijeli, jednom.
2. `diagnose` — jer je prva stvar koju ćeš raditi vjerojatno popravak.
3. Skill za područje koje diraš.

## Zašto baš ovi

Svaki pokriva mjesto gdje se u praksi izgubilo najviše vremena:

- **report-change** — tri formata su se mjesecima razilazila jer je svaki
  računao svoje. Ista greška s obrnutom skalom rizika popravljena je šest puta.
- **scoring** — ocjena mjeri dostupnost sadržaja, ništa više. Većina prigovora
  na „krivu ocjenu" je nesporazum o tome, ne problem s težinama.
- **market-price** — 59,6 % oglasa je zbog jedne fallback koordinate završilo u
  krivoj gradskoj četvrti, a nijedna brojka nije izgledala sumnjivo.
- **config-over-code** — jedna zgrada u pet naselja i četrdeset planskih zona
  nije bug u kodu nego nepostavljena zastavica.
- **frontend** / **backend** — konvencije koje se najčešće prekrše iz navike
  (ručni auth headeri, `score.categoryName`, `Console.WriteLine`, izgubljen SRID).
- **sql-migration** — `RAISE NOTICE` na kraju skripte javlja uspjeh i kad se
  ništa nije dogodilo.
- **verify-deploy** — dvaput u jednoj sesiji „ne radi" je značilo „container
  vrti staru sliku".
- **diagnose** — poruka o grešci nije uvijek istina o uzroku; `42703` je jednom
  poslao cijelu sesiju u krivom smjeru.

## Instalacija kao Claude Code / Cowork skillovi

```bash
mkdir -p .claude/skills
cp -r agent-skills/* .claude/skills/
```

Nakon toga se pojavljuju u popisu skillova i pozivaju imenom (`/report-change`).

**Uređuj ovdje u `agent-skills/`, pa prekopiraj** — jedan izvor istine. Kopija u
`.claude/skills/` koja se uređuje zasebno raziđe se u tjedan dana.

## Održavanje

Skill koji upućuje na funkciju koja više ne postoji gori je od nikakvog. Kad
mijenjaš nešto što je ovdje opisano, ažuriraj i skill. Brza provjera da tvrdnje
još stoje:

```bash
grep -q 'export async function buildReportModel' Fronted/dream-dwell/src/utils/reportModel.js
grep -q 'negativeCategoryIsAConcern'             Fronted/dream-dwell/src/utils/scoreCategoryFlags.js
test -f backend/Commands/check-marketprice-migrations.sql
```
