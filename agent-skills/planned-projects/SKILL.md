---
name: planned-projects
description: Guide for DreamDwell planned-project sources and the candidate review queue (PlannedProjectSources, PlannedProjectCandidates, ArcGIS import, Manager tabs "Izvori projekata" / "Predloženi projekti"). Use when adding or editing a scraper source, fixing a duplicate/missing candidate, changing a field/category/status mapping, or when "drugi run stvara duplikate" / "kandidat bez lokacije" / "promijenjeno status" / "nemapirana kategorija".
---

# Planirani gradski projekti (izvori + red za pregled)

Dvije tablice, **izvan ocjene i izvještaja** (faza D/E ih tek poveže). Izvor je
ArcGIS FeatureServer Grada Zagreba; isto za drugi grad je **redak u
`PlannedProjectSources`, ne deploy**.

## Granica — ne prelazi je

Ništa od ovoga ne ulazi u scoring ni u generatore izvještaja
(`buildShareReportSnapshot.js` / `detailsDocxGenerator.js` /
`detailsPdfGenerator.js` / `SharedReportView.js`). Ako treba dirati te fajlove
za ovu značajku — stani, to je faza D/E, izvan opsega.

## Idempotentnost — pravilo koje se ne pregovara

`UNIQUE (SourceId, ExternalId)` + `ContentHash` nad **mapiranim** poljima.

```
isti (SourceId, ExternalId):
  LastSeenAt      → uvijek
  isti ContentHash → ne dira se ništa drugo
  drugi hash       → osvježe polja; ako ReviewStatus != 'novo' → 'promijenjeno'
```

Operaterova odluka (ReviewedBy/At/Note/IsNegativeOverride) **nikad** se ne
prebrisuje — samo se označi `promijenjeno` za ponovni pregled. Drugi run ne
stvara duplikate i ne mijenja `prihvaceno`/`odbijeno`/`ignorirano` (ako se
izvor nije promijenio).

`ContentHash` ide nad **mapiranim** sadržajem, ne nad sirovim `RawJson` —
drugačiji redoslijed polja u izvoru ne smije izgledati kao promjena.

## Mapiranje živi u jsonb, ne u kodu

`FieldMapping` (naše ime ← ime u izvoru), `CategoryMapping` i `StatusMapping`
(vrijednost izvora → naš ključ, `*` je fallback). Vrijednost koja nije u mapi
**ne pada u kod** — ide u `planned-other`, a Manager prijavi nemapirane
kategorije kao upozorenje (najkorisniji detalj taba „Izvori projekata").

Nikad `if (vrsta === 'ŠKOLSKI OBJEKTI')` — to ide u `CategoryMapping`.

## Geometrija i preciznost — isto pravilo kao kod cijena (§2.6)

- `geom_4326` je **običan stupac + trigger**, ne generirani: ArcGIS može dati
  točku/liniju/poligon izravno; trigger ga gradi iz Lat/Lon samo kad ga nema.
- Bez geometrije → `Lat`/`Lon` NULL, `LocationPrecision = 'unknown'`, i
  kandidat **nije na karti** ( oznaka „bez lokacije").
- **Nikad fallback na centar grada/četvrti.** To je jednom dalo 59,6 % oglasa
  u jednoj četvrti; ovdje vrijedi isto. Radije `unknown` nego pogođena točka.
- Izvor vraća SRID 3765; tražimo `outSR=4326` u `QueryParams` i **provjerimo**
  da stvarno vraća 4326. Točka s krivim koordinatama (npr. x > 1000) se odbacuje.

## Uvoz

`Business/Services/PlannedProjects/PlannedProjectImportService.cs`: paginacija
preko `resultOffset`/`resultRecordCount` dok `exceededTransferLimit`; Serilog;
`catch` se ne guta. Endpointi u `Controllers/PlannedProjectController.cs` su
**zatvoreni** (FallbackPolicy; bez `[AllowAnonymous]`). DTO `timestamp`/`date`
→ `DateTime?`, nikad `DateOnly?`.

## Provjera

```bash
dotnet build WebApplication1/DreamDwell.csproj
dotnet test  WebApplication1/DreamDwell.Tests/DreamDwell.Tests.csproj
```

Stanje migracija:
```
\i backend/Commands/check-plannedprojects-migrations.sql
```
Protiv baze koju backend stvarno koristi (vidi skill `sql-migration`).
