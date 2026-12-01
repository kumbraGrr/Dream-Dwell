---
name: backend
description: Guide for .NET 8 work in the DreamDwell backend (backend/WebApplication1) — controllers, authorization, logging, EF and Dapper, PostGIS geometry, DTO types, timeouts. Use when adding or changing an endpoint, when a query is slow, when a cast or SRID error appears, or before exposing anything publicly. Also for "novi endpoint", "401 na API", "spor upit", "SRID", "Invalid cast", "Console.WriteLine".
---

# Backend konvencije

.NET 8, PostgreSQL + PostGIS, Keycloak (JWT), EF Core + Dapper.

## Autorizacija je zatvorena po defaultu

`Program.cs` postavlja `FallbackPolicy` koji traži autentificiranog korisnika.
**Sve bez eksplicitnog atributa je zatvoreno.** Jedine iznimke:

- `SharedReportController` GET `/api/report/{id}` — link prema klijentu
- `MapHealthChecks("/health")` i `("/ready")` — mapirani izvan controller
  pipelinea, pa im treba `.AllowAnonymous()` inače container probe dobije 401

Novi endpoint je dakle zatvoren automatski. Ako ga otvaraš — obrazloži u
komentaru i drži ga usko. `MarketPriceController` je nekad imao deset
`[AllowAnonymous]` endpointa, uključujući goli `GET /api/MarketPrice` koji je
vraćao svaki scrapean oglas sa `SourceUrl`.

## Geometrija — SRID 3765

Sva hrvatska geometrija je HTRS96 / **SRID 3765**. WKT round-trip **gubi** SRID:

```csharp
geom.SRID = 3765;   // uvijek nakon parsiranja WKT-a
```

`Infrastructure/Data/Repositories/GenericPointWithConfigRepository.cs`, 4 mjesta.
Bez toga `Polygon.Contains(point)` vraća false za svaku zagrebačku adresu, tiho i
bez greške. Ne poništavaj.

## Tipovi u DTO-ima

Stupci `timestamp` mapiraju se na **`DateTime?`**, ne `DateOnly?`. Kriv tip ruši
cijeli endpoint s:

```
Invalid cast from 'System.DateTime' to 'System.DateOnly'
```

Poruka spominje stupac po **indeksu**, ne po imenu — pa se lako protumači kao
problem u bazi.

## jsonb stupac na CLR tip koji nije string

Npgsql 8 je izbacio refleksijsko JSON mapiranje iz zadanih resolvera. Stupac
`jsonb` mapiran na `Dictionary<…>`, POCO ili `JsonNode` **puca pri čitanju**:

```
Npgsql.Internal.ResolverFactories.UnsupportedTypeInfoResolver`1.GetTypeInfo(...)
```

Poruka izlazi duboko iz serializatora i na API-ju se vidi kao goli 500 — čita se
kao problem s bazom, a nije. `string` i `JsonDocument` rade i bez ičega.

Rješenje je jedna linija na data source builderu:

```csharp
dataSourceBuilder.EnableDynamicJson();
```

Postavljeno je na **oba** mjesta gdje se gradi veza: `Program.cs` i
`DreamDwellContext.OnConfiguring` (potonji za EF alate i testove). U
`OnConfiguring` pazi na fallback `"Name=ConnectionStrings:…"` — to je EF-ova
indirekcija, ne connection string, i `NpgsqlDataSourceBuilder` ju ne zna
raščlaniti; taj slučaj mora ići starim putem.

Zatekao ovo na `PlannedProjectSource.FieldMapping / CategoryMapping /
StatusMapping`.

## Logiranje

Serilog. `Console.WriteLine` je legacy — `ConfigController` je migriran, ostali
nisu. **Novi kod uvijek Serilog.**

```csharp
_logger.LogWarning("Valhalla nedostupan, degradiram na krug 1 km za {Lat},{Lon}", lat, lon);
```

Nikad ne gutaj `catch` bez traga. Iznimke hvata
`Middleware/GlobalExceptionMiddleware.cs` i vraća ProblemDetails s `traceId`.

JWT debug middleware logira **samo otisak** tokena (prvih 8 + zadnja 4). Ne
mijenjaj da logira cijeli token.

## Performanse

- **Ne radi živi point-in-polygon po velikim tablicama.** Obrazac koji koristimo:
  generirani `geom_4326` stupac + GiST indeks + denormalizirani FK
  (`SettlementId`, `OpcinaId`) koji trigger popuni pri upisu. Upit onda radi
  equi-join umjesto ~27 M prostornih testova.
- `HeavySpatialQueryCommandTimeoutSeconds` je 120 s **zbog jednog preostalog
  korisnika** (`hex-opcina-cross`, Manager dijagnostika). Nije dozvola za nove
  spore upite.
- Rječnik umjesto `FirstOrDefault` u petlji — `ToDictionary` jednom, pa lookup.
  N+1 je već jednom čistio cijeli sprint.

## Isti Valhalla poziv za sve

`ConfigurationService.GetPolygonWkt` zove `IIsochroneService` kako bi dijelio
**isti** poziv s `/api/contours/`. Bez toga get-points (`times=[15]`) i contours
(`times=[5,10,15,30]`) proizvedu različit „15-minutni" poligon i brojevi POI-a se
raziđu.

`ResolveSearchPolygonAsync` vraća `(string Wkt, bool IsFallback)`. Kad Valhalla
padne, degradira na krug od 1 km i logira Warning. `IsFallback` se trenutno baca
(`var (polygon, _) = …`) — površiti ga klijentu je u backlogu.

## Migracije

Ručne SQL skripte u `backend/Commands/`. Vidi skill `sql-migration` — pribijena
shema, `public.` kvalifikacija, idempotentnost i samoprovjera koja **puca**.

EF migracije postoje u `Infrastructure/Migrations/` za shemu koju EF drži.

## Provjera

```bash
dotnet build                              # uvijek
dotnet test                               # DreamDwell.Tests
```

Nakon deploya provjeri da stvarno radi nova slika — vidi skill `verify-deploy`.
Migracija u bazi + stari container = i dalje ne radi.

## Tajne

Nikad u `appsettings.json` ni u compose. `.env` (gitignored) +
`dotnet user-secrets`. Vidi `docs/postavljanje/SECRETS_ROTATION.md`.

## Prenosivost

- **Ponašanje po sloju čita se iz `Configuration` / `Categories`**, ne iz imena
  tablice. Novi izvor podataka u drugom gradu dobije iste `SemanticTags` i
  postojeći kod ga prepozna.
- **SRID 3765 je hrvatski.** Kad se pojavi druga država, projekcija postaje
  konfiguracija. Do tada ju barem drži na jednom mjestu, ne raspršenu po
  repozitorijima.
- **Ne uvodi novu granu po gradu u controlleru.** Ako se ponašanje razlikuje,
  razlikuje se podatak — dodaj stupac ili konfiguracijsku tablicu.
- **Endpoint koji vraća „sve" mora podnijeti prazno.** Grad bez nekog sloja
  vraća prazan popis, ne 500 i ne izmišljeni default.
