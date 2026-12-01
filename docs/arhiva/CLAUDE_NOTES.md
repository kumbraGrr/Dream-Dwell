# Claude / AI Notes — DreamDwell (ARHIVA)

> ⚠️ **Ovaj dokument više nije mjerodavan.**
>
> Jedini opći kontekst projekta je **`AI_CONTEXT.md`** — tamo su konvencije,
> code map, namjerno nedovršene stvari, operativne napomene i backlog, u obliku
> koji čita svaki AI alat (Claude, GLM, Cursor, Copilot).
>
> Ovo ostaje kao arhiva: sadrži povijest sprinteva i nekoliko detalja koji nisu
> prenijeti jer su bili zastarjeli ili preuski. Ako se nešto ovdje i u
> `AI_CONTEXT.md` razilazi — **vrijedi `AI_CONTEXT.md`**.
>
> Ne ažuriraj ovaj dokument. Ažuriraj `AI_CONTEXT.md`.

---

> **Read this first** before doing any work. It captures the conventions,
> work-stream state, and decisions accumulated across multiple sessions.
> Re-read after every reset; update when you finish a meaningful chunk.

Companion to `AI_CONTEXT.md` (which describes the *product*); this file
describes the *current development state and code conventions*.

---

## 1. Quick orientation (read in 60 seconds)

- **Stack:** .NET 8 backend (`backend/WebApplication1`), React frontend
  (`Fronted/dream-dwell`), PostgreSQL + PostGIS, Keycloak, Valhalla, Nominatim,
  TomTom, OpenTripPlanner, optional Ollama for AI insight.
- **Production:** `https://app.mapzez.com` / `https://auth.mapzez.com`,
  deployed via `docker-compose.mapzez.yml` + nginx reverse proxy.
- **Local dev:** `docker-compose.local.yml` (project name `dreamdwell-local`).
- **Working directory** for all code is the main repo at
  `C:/Users/Korisnik/Desktop/DreamDwell/Proj` — NOT a worktree.
- **Frontend folder is misspelt** as `Fronted/` (intentional, do NOT rename).
- **Secrets policy:** never paste into appsettings/compose. Use `.env` (gitignored)
  + `dotnet user-secrets`. See `SECRETS_ROTATION.md`.

## 2. Sprint / work-stream state

| Stream | State | Notes |
|---|---|---|
| Sprint 0 — Production hygiene | ✅ done | secrets out of repo, `.env` template, Serilog, exception middleware, `/health` + `/ready`, CORS from env |
| Bug cleanup batch (7 items) | ✅ done | `deletePoiRecord` dup, transport keyword filter, Console.WriteLine→Serilog, N+1 lookups, `AI__PROMPTVERSION` dup, KC_HOSTNAME hardcoded, city_zagreb TODO |
| DOCX Phase A (cover, headers, page-breaks) | ✅ done | brand color `#667EEA`, score 0–10, top-3 pros/cons, footer page numbers |
| DOCX Phase B (typography hierarchy) | ✅ done | helpers `sectionHeading`/`subHeading`/`tertiaryHeading`/`caption`, brand-styled tables |
| DOCX Phase C (map embed, score bars) | ✅ done | html2canvas + WebGL fallback, `█/░` Unicode score bar |
| DOCX Phase D1 (rich conclusion, persona) | ✅ done | section 10 with 7 sub-sections including persona analysis + zone percentile |
| DOCX Phase D2 (buka, market, multi-dest commute) | ✅ done | WMS SKB table, MarketPrice €/m² fetch, 4 fixed Zagreb destinations |
| DOCX D2+ (crime, earthquake, "bolje od X%") | ✅ done | extractors for Police_station_area & najveci_intenzitet_potresa_poligoni; zone percentiles in section 10 |
| User-friendly category names everywhere | ✅ done | `categoryMetaById` plumbed into DOCX, PDF, snapshot via `getScoreCategoryDisplayName` |
| **Report credibility pass** | ✅ done | headline score renamed "Ukupna ocjena" → **"Dostupnost sadržaja"** everywhere; PDF cover moved 0-100 → 0-10; PDF `cityDistrict` fallback ported from DOCX; env-risk caption no longer contradicts noise/seismic blocks; seismic "MSC" scale name removed; avg-distance → median of 5 nearest; hr locale diacritics |
| **PDF parity with DOCX (Phase E2)** | ❌ pending | cover 0-10 ✅ done; PDF still lacks: merged accessibility table, multi-dest commute, persona/zone-percentile conclusion, crime, earthquake, market price |
| **SharedReport parity (Phase E3)** | ✅ mostly | earthquake, market price, education split, risk levels now in `SharedReportView.js`. Still missing: multi-dest commute, persona, zone percentile |
| **Report correctness pass (v3)** | ✅ done | see `PLAN-report-v3.md`. Risk-scale inversion fixed in all 3 generators; polygons out of amenity totals; education split by level; district resolved from display_name; earthquake value surfaced; market price added |
| **MarketPrices perf + geocode provenance** | ✅ code done, ⚠️ deploy pending | see `PLAN-marketprices-perf.md`. SQL applied; **backend build was NOT deployed as of last check** |
| **Sprint 1 — multi-tenant for agencies** | ❌ pending | next big strategic step (B2B unlock) |
| Polish backlog | open | see §7 below |

## 3. Critical conventions (don't break)

### 3.0 Configuration over code — THE governing rule

**Before changing code to fix report behaviour, check whether an existing
configuration flag already covers it. Prefer the flag. Every time.**

The product has to work for cities other than Zagreb. Anything hard-coded to
one city's data — a table name, a radius, a layer-specific branch — is a
liability the moment someone loads Split or Rijeka. Behaviour that varies by
city or by layer belongs in the `Configuration` / `Categories` tables, editable
through Manager, not in a `.js` or `.cs` file.

Flags that already exist per layer (`Configuration`, falling back to
`Categories` when the configuration value is null):

| Flag | What it controls | Manager location |
|---|---|---|
| `OnlyCountWhenContainsLocation` | Keep ONLY polygons containing the address/building. Everything else in the search area is dropped. | Configurations → polygon layer → „Count only when polygon contains the searched location" |
| `AllowMultipleContaining` | May a point/building sit in several polygons of this layer at once? `false` collapses to one. | Configurations → polygon layer |
| `AnalysisRadiusMeters` | Radius for the coverage-% circle **only**. Does NOT limit which polygons are returned. | Configurations → „Analysis radius (m)" |
| `IncludeInTotals` | Does this layer count toward totals/score? | Configurations |
| `IsInformationOnly` | Layer is context, never scored. | Configurations |
| `ShowToClient` | Visible in client-facing output. | Configurations |
| `NoteWhenContainsLocation` / `NoteWhenNotContainsLocation` | Static note text per layer. **No placeholder support** — cannot interpolate a column value. | Configurations / Categories |
| `IsNegative`, `NegativeImpactMaxDistanceKm` | Risk category and the distance beyond which the risk stops applying. | Categories |
| `SemanticTags` | `education-primary`, `walkability-shops`, … — how report code recognises a layer without hard-coding its name. | Categories |

Corollary: when report code needs to know "what kind of layer is this?", read a
semantic tag or a flag. Do not match on a Croatian table name. Existing
table-name regexes (`resolveLayerKind`, `ZONE_PATTERNS`) are legacy fallbacks
for layers whose flags are not yet set — they are not the pattern to copy.

### 3.0.1 How the polygon search area actually works

Frequent misunderstanding, worth stating plainly:

- The search area for **every** polygon layer is the **15-minute pedestrian
  isochrone** (`ConfigController.GetPolygons` → `ResolveSearchPolygonAsync(location, "pedestrian", 15)`).
  It is not 500 m, and `AnalysisRadiusMeters` does not change it.
- `AnalysisRadiusMeters` builds a circle used *only* for `coveragePercent`.
- So a planning layer returns every zone polygon in the whole isochrone —
  hundreds of them — unless `OnlyCountWhenContainsLocation` is set.
- With that flag on, `PolygonContainsLocation` keeps a polygon only if the
  **building footprint overlaps it by ≥ 50 %** (`SubstantialOverlapThreshold`),
  with the building centroid as fallback, and the clicked point as last resort.
  The footprint reaches the backend only when the user picked a building before
  running the analysis; otherwise it degrades to point-in-polygon.

### 3.1 SRID handling (geometry)
- All Croatian geometry stored in PostGIS as **HTRS96 / SRID 3765**.
- WKT round-trip drops SRID. Always restore explicitly:
  ```csharp
  geom.SRID = 3765;
  ```
  See `Infrastructure/Data/Repositories/GenericPointWithConfigRepository.cs`
  (4 places). This was the root cause of `Polygon.Contains(point)` returning
  false for every Zagreb address. Don't undo.

### 3.2 Isochrone / contour ordering
- Valhalla returns isochrones in arbitrary order. Backend reads
  `properties.contour` (minutes) and sorts ascending in
  `IsochroneService.GetPedestrianIsochroneContours`.
- Frontend reads `feature.properties.minutes` (NOT array index). See
  `Fronted/dream-dwell/src/components/SearchBox.js` `addContours()`.

### 3.3 Polygon-for-filter unification
- `ConfigurationService.GetPolygonWkt` calls `IIsochroneService` so it
  shares the **same** Valhalla call as `/api/contours/`. Without this,
  get-points (`times=[15]`) and contours (`times=[5,10,15,30]`) produced
  different "15-min" polygons and POI counts diverged.

### 3.4 Routing fallback visibility
- `ConfigController.ResolveSearchPolygonAsync` returns `(string Wkt, bool IsFallback)`.
  When Valhalla fails, helper logs a structured Serilog **Warning** and
  degrades to a 1 km HTRS96 circle. `IsFallback` flag is currently dropped
  (`var (polygon, _) = ...`) — surfacing it to clients is a known TODO.

### 3.5 Information-only handling
- `ConfigurationModel.IsInformationOnly = true` configurations show on the
  map and in reports but do NOT affect score (`ScoreController` skips them).
- Frontend export filter `buildCategoryEntriesForExport()` in `Details.js`
  always includes info-only items (regardless of `containsSearchedLocation`)
  so PDF/DOCX/Shared can render the dedicated "Informativni slojevi" section.
- UI filter `filterCategoryMapForDisplay()` is stricter — only shows
  info-only when contextually relevant. Don't merge the two filters.

### 3.6 Category labels
- ALWAYS use `getScoreCategoryDisplayName(score, categoryMetaById)` for score
  rows in DOCX/PDF/snapshot. NEVER inline `score.categoryName` —
  hex-scoring backend doesn't carry user-friendly names.
- For category groups (entry with `items[]`), use
  `getCategoryEntryDisplayLabel(entry)` (uses first item's UF name).
- For "Pokrivenost po konfiguracijama" rows, `polygonCoverageLabels(polygon, categoryMetaById)`.
- All defined in `Fronted/dream-dwell/src/utils/categoryLabel.js`.

### 3.7 Brand tokens (DOCX)
Single source in `Fronted/dream-dwell/src/utils/detailsDocxGenerator.js`
under `BRAND` constant. Hex codes are 6 chars without `#` (docx library
requirement). Score bands map via `scoreColor(0..10)`:
- ≥7 → `#15803D` (green)
- ≥4 → `#D97706` (amber)
- <4 → `#DC2626` (red)

When adding to PDF/SharedReport, MIRROR these — don't reinvent.

### 3.8 Croatian date format
`${d}.${m}.${y}.` — NO space between month and year. Reference report uses
this; `dateStr` in DOCX and PDF both correct as of the credibility pass.

### 3.9 The headline score is "Dostupnost sadržaja", not "Ukupna ocjena"
The algorithm measures POI density + proximity. It does NOT model prestige,
quiet, green space, view, or building quality. Consequence: dense residential
districts (Špansko 9/10) outrank sought-after quiet ones (Pantovčak), which
reads as a broken score to anyone who knows Zagreb and discredits every other
number in the report.

Until negative factors are folded into the total, the label must state what is
actually measured. Do not rename it back. All four surfaces must agree —
`detailsDocxGenerator.js` (cover + Podaci o lokaciji), `detailsPdfGenerator.js`
(cover + summary), `buildShareReportSnapshot.js` (`urbanScoreTitle`),
`SharedReportView.js`, plus `scoreResults.totalLabel` in both locales.

Cover blocks also carry a one-line caption naming what is excluded (buka,
sigurnost, seizmika) — those have their own sections and their own verdicts.

### 3.10 Distance column is median-of-5-nearest, not mean
`getCategoryStats()` in `Details.js` (mirrored in `buildShareReportSnapshot.js`
and `detailsPdfGenerator.js`). A mean over every POI inside the radius measures
the *radius*: in a real 15-min report every category came out 560–790 m, so the
column ranked nothing. Field is still named `avgDistance`/`avgDistanceM` for
snapshot back-compat — rename together or not at all.

### 3.11 Negative categories use an INVERTED scale — 10 is GOOD

For `IsNegative` categories `ScienceBasedScoring.NegativeCategoryQuality` returns
quality 1.0 when the nearest hazard is at/beyond MaxDistanceKm, and
`score = 1 + quality * 9`. So:

```
score 10 → hazard far away / absent → LOWEST risk
score 1  → hazard right here        → HIGHEST risk
```

All three generators read `score >= 7 → "Visok"`, which is backwards. A location
printed "Klizišta: Visok, 10/10" next to its own note saying the location is
outside any landslide area. The PDF even coloured 10/10 red.

**Never band a risk score inline.** Use
`scoreCategoryFlags.riskLevelFromNegativeScore(s)` and
`negativeCategoryIsAConcern(s)`. The latter also honours
`negativeImpactApplies`, which the backend sets false when the hazard is beyond
`NegativeImpactMaxDistanceKm`.

This mistake has been made **six times** in six places (snapshot risk levels,
snapshot cons, DOCX risk levels, DOCX SWOT threats, DOCX cons, PDF cons). Each
fix was correct and local, and the bug simply resurfaced elsewhere, because the
threshold kept being retyped. If you find yourself writing `score >`, `score >=`
or `?? 0) >` anywhere near a category that might be negative — stop, and call
the helper. `reportSync.test.js` covers all six shapes.

### 3.11a Renderers read the model, they do not compute

`utils/reportModel.js` → `buildReportModel()` is the single async entry point.
It resolves the market context and returns the snapshot. DOCX, PDF and the web
report all take it as `reportModel` and **render only**.

A renderer must not fetch and must not derive a figure. The DOCX used to issue
three of its own fetches and print an unfiltered **mean** €/m² while the screen
showed a precision-filtered **median** from the configured `MarketPriceLevels`
chain — two documents about one address quoting two different prices, both
labelled "prosječne cijene". If a renderer needs a number, add it to the model.

Shared conclusion logic lives in `utils/reportConclusion.js` (verdict,
walkability verdict, lifestyle profiles, SWOT, audience fit) and
`utils/reportCompare.js` (context compare, A/B/C compare, closing summary).

All three formats follow the same outline: **1 (1.1–1.x), 2, 3, 4 (4.1–4.x), 5**.

### 3.12 Geocode precision — fail closed

`MarketPrices.GeocodePrecision` ∈ `exact · street · district · city · unknown`.
Only `exact` and `street` may enter per-AREA statistics (settlement / općina).

Why it exists: 59.6 % of all listings (2 408 / 4 040) sat in *Gornji grad -
Medveščak* because `price_scraper.py` assigned `ZAGREB_CENTER` (45.815, 15.982)
to every listing it failed to geocode — and that point is the cathedral, inside
that district. Every district median was consequently wrong, and every other
district was starved.

Rules:
- `NULL` is **not** reliable. DB enforces `NOT NULL DEFAULT 'unknown'`.
  A writer that forgets the column produces a row that is *excluded*, never one
  silently *trusted*. An under-counted district is visible; a wrongly-counted
  one is not.
- `stats-overall` deliberately does NOT filter on precision — a city-wide figure
  does not depend on placement within the city. That is the level legacy rows
  are honest at.
- Legacy rows are **not** being re-geocoded (decision: their addresses are
  gone). Area aggregates repopulate as new scrapes land.
- `price_scraper.py` warns when ≥25 % of a run falls back to a centroid.
  The original bug hid inside an INFO line.

### 3.13 Authorization is deny-by-default

`Program.cs` sets a `FallbackPolicy` requiring an authenticated user. Anything
without an explicit attribute is closed. Explicit opt-outs, and the only ones:
- `SharedReportController` GET `/api/report/{id}` — the client-facing link
- `MapHealthChecks("/health")` / `("/ready")` — mapped outside the controller
  pipeline, so they need `.AllowAnonymous()` or the container probes 401

`MarketPriceController` is `[Authorize]` at class level. It previously had ten
`[AllowAnonymous]` endpoints including a bare `GET /api/MarketPrice` returning
every scraped listing with its `SourceUrl`. Do not reopen; add a separate
narrowly-scoped endpoint if a public widget is ever needed.

Frontend note: `AuthContext.js` installs a **global `window.fetch` wrapper**
that attaches the bearer token to every `/api` call. Modules therefore do not
need explicit headers — but do not rely on that outside React (e.g. Node tests).

### 3.14 Market price is always qualified

`marketPrices.resolveMarketContext` walks settlement → općina/district →
whole dataset and returns which level it landed on. The report **must** print
that level: an unqualified city-wide median reads as if it described the street.

Two traps already hit:
- `Number(field(row, 'X'))` where the field is missing → `Number(null)` is `0`,
  which is finite. That rendered "0 €/m²" labelled as a median. Use `numField`.
- Median is preferred, but an older backend has no `MedianPricePerM2`. Falling
  back to the mean is fine; **calling it a median is not**. `statLabel` carries
  the truth.

Never pass the raw Nominatim `address.city_district` — it returns "Zagreb" for
Zagreb addresses. Use `resolveAdministrativeUnits()`.

## 4. Code map (where things live)

### Backend
| Path | What |
|---|---|
| `backend/WebApplication1/Program.cs` | Serilog, JWT, CORS from env, `/health` `/ready`, exception middleware |
| `backend/WebApplication1/Middleware/GlobalExceptionMiddleware.cs` | catches all, returns ProblemDetails with traceId |
| `backend/WebApplication1/HealthChecks/` | DatabaseHealthCheck + KeycloakHealthCheck |
| `backend/WebApplication1/Controllers/ConfigController.cs` | `get-points`, `get-polygons`, `get-polygon-wkt`. Uses `ResolveSearchPolygonAsync` helper. Has `categoryMetaById`-equivalent dictionary lookups (ToDictionary, not FirstOrDefault). |
| `backend/WebApplication1/Controllers/ContoursController.cs` | returns `properties.minutes` per feature |
| `backend/WebApplication1/Controllers/MarketPriceController.cs` | `/stats-by-settlement` aggregates listings |
| `backend/WebApplication1/Business/Services/Geom/IsochroneService.cs` | `GetPedestrianIsochroneContours` returns `List<IsochroneContourPolygon>` (NOT bare Polygon) |
| `backend/WebApplication1/Business/Services/GenericServices/ConfigurationService.cs` | `GetPolygonWkt` shares Valhalla call with IsochroneService |
| `backend/WebApplication1/Infrastructure/Data/Repositories/GenericPointWithConfigRepository.cs` | WKT parse + `SRID = 3765` (4 places) |
| `backend/WebApplication1/Infrastructure/Data/Database/DreamDwellContext.cs` | EF mapping incl. explicit `IsInformationOnly` Property() |
| `backend/WebApplication1/Infrastructure/Migrations/20260414120000_AddSectionAndInfoOnlyFields.cs` | adds `IsInformationOnly` boolean column |

### Frontend — report generators
| Path | What |
|---|---|
| `Fronted/dream-dwell/src/utils/detailsDocxGenerator.js` | Cover w/ logo, sections 1–10 + Napomena. Helpers: `para`, `sectionHeading`, `subHeading`, `tertiaryHeading`, `caption`, `tableFromData`, `scoreColor`. Constants: `BRAND`, `ZAGREB_DESTINATIONS`. Extractors and education bucketing now live in shared modules — do not re-add private copies here. |
| `Fronted/dream-dwell/src/utils/detailsPdfGenerator.js` | partially up-to-date. Has score labels via `categoryMetaById`. **Missing:** Phase D1/D2/D2+ content. Has its own visual system (jsPDF) — DON'T port DOCX styling, port content. |
| `Fronted/dream-dwell/src/utils/buildShareReportSnapshot.js` | builds JSON for `/report/<id>`. Has earthquake, market, education split, zone distances, info-layer collapse. Exports `resolveAdministrativeUnits`. **Missing:** multi-dest commute, persona, zone percentile. |
| `Fronted/dream-dwell/src/components/SharedReportView.js` | React renderer for shared link. Reads `snapshot.*`. Already has `noiseSkb`, `informationLayers`, `aiInsight`. Needs new sections when snapshot fields added. |
| `Fronted/dream-dwell/src/utils/reportContent.js` | **shared** crime + earthquake extractors, and `CRIME_UNIT_VERIFIED` (see §6) |
| `Fronted/dream-dwell/src/utils/educationBuckets.js` | **shared** education bucketing by level + `toTitleCaseHr`. Used by DOCX and snapshot |
| `Fronted/dream-dwell/src/utils/marketPrices.js` | **shared** price fetch + `resolveMarketContext` (settlement → district → overall) + `buildMarketSnapshot` |
| `Fronted/dream-dwell/src/utils/scoreCategoryFlags.js` | `riskLevelFromNegativeScore`, `negativeCategoryIsAConcern`, `negativeImpactApplies` — see §3.11 |
| `Fronted/dream-dwell/src/utils/reportModel.js` | `buildReportModel()` — the single async entry point all three formats render from (§3.11a) |
| `Fronted/dream-dwell/src/utils/reportConclusion.js` | Section 4 blocks: verdict, walkability verdict, profiles, SWOT, audience |
| `Fronted/dream-dwell/src/utils/reportCompare.js` | Context compare (3 dimensions), A/B/C compare, closing summary |
| `Fronted/dream-dwell/src/utils/reportSync.test.js` | Guards that the three formats agree; covers all six inverted-scale shapes |
| `Fronted/dream-dwell/src/utils/infoLayerCollapse.js` | collapses containing polygons per layer kind (settlements/landuse/other) |
| `Fronted/dream-dwell/src/utils/apiAuth.js` | single `apiAuthHeaders()`; three modules used to have private copies |
| `Fronted/dream-dwell/src/utils/categoryKeywordMatch.js` | `EDUCATION_KEYWORDS`, `EDUCATION_SUBTYPES`, `TRANSPORT_KEYWORDS`, `categoryEntryLooksEducational`, `categoryEntryLooksTransport`, `educationSubtypePresent` |
| `Fronted/dream-dwell/src/utils/categoryLabel.js` | label resolution (UF > displayName > categoryName fallback chain) |
| `Fronted/dream-dwell/src/utils/wmsSkbFetch.js` | noise WMS GFI for Zagreb |
| `Fronted/dream-dwell/src/components/Details.js` | top-level wiring; `generatePdf`/`generateDocx`/`buildShareReportSnapshot` calls all pass `categoryMetaById` |
| `Fronted/dream-dwell/src/components/SearchBox.js` | POI/contour fetch; `apiAuthHeaders()` pattern using `window.keycloak.token` |

### Translations
- `Fronted/dream-dwell/src/locales/{hr,en}/translation.json`
- New top-level `informationLayers` namespace (D1) with title, hint, badge,
  inside, outside, categorySuffix, configHint, attributeColumn, valueColumn,
  itemFallback, andMore.

## 5. Polygon-driven data extractions (pattern to reuse)

DOCX has **3 helpers** that pull domain data from `configPolygons`:

```js
extractCrimeFromPoliceAreas(configPolygons)
  → { rate, puName, level, sourceTable } | null
  // tableName matches /police.+(area|station)/i; reads crime_rate column

extractEarthquakeIntensity(configPolygons)
  → { intenzitet, opis, podkategorija, sourceTable } | null
  // tableName matches /(intenzitet.+potres)|najveci_intenzitet_potresa|potresn/i

fetchMarketPricesForSettlement(settlementName)
  → { primary: {settlementName, avgPricePerM2, listingCount}, all: [...] } | null
  // calls GET /api/MarketPrice/stats-by-settlement, picks by settlement name
```

When adding new "polygon X has column Y → render Z" sections:
1. Match tableName loosely (case-insensitive substring + variations).
2. Find polygon with `containsSearchedLocation === true`.
3. Read columnNames/columnValues by predicate (regex).
4. Return `null` on any missing → caller silently skips section.

## 6. Active known-broken-on-purpose

- **Verbose `Console.WriteLine` in non-Config controllers** — only `ConfigController`
  was migrated to Serilog. Other controllers still log via Console.
- **`ScoreController` size** — 825 lines, untouched. Refactor into
  `ScoringCalculator` separate class is in backlog.
- **`hex_scores` Zagreb-only** — `appsettings.json:ClientScoring:_TODO_` notes
  the multi-city blocker. Do NOT silently extend; needs schema discussion.
- **JWT debug middleware** logs only token *fingerprint* (first 8 + last 4),
  not full token. Don't change to log full token.
- **Crime figure is suppressed on purpose** — `reportContent.CRIME_UNIT_VERIFIED
  = false` hides it in every generator at once. The observed value (60.8) does
  not match MUP's per-100 000 offence figures (those are four-digit) and sits
  squarely in the range of MUP's *clearance rate*, which would mean the scale is
  **inverted** — 60.8 would be good news. Publishing a risk number with a
  possibly reversed sign is worse than publishing nothing. To enable: compare
  the full per-PU `crime_rate` distribution against MUP tables for the relevant
  year, fix the banding if it turns out to be a clearance rate, then flip the
  flag.
- **Per-area price aggregates are empty by design right now.** Every existing
  `MarketPrices` row is `unknown`/`city`/`district` (§3.12) and those are
  excluded. Reports therefore fall back to "šire područje". This self-heals as
  scrapes land with `exact`/`street`. Do not "fix" it by re-admitting
  `unknown`.
- **`hex-opcina-cross` still does a live spatial join** — it is the last user of
  `pt_3765` / `SqlSettlementGeomHtrs96` and the reason
  `HeavySpatialQueryCommandTimeoutSeconds` is still 120 s. Manager diagnostic
  only, not on the report or map path. Migrate it to the FK columns, then lower
  the timeout.
- **`--regeocode-detail` exists but is deliberately unused.** Decision was not
  to re-fetch old listing pages. Kept as a tool.

## 7. Backlog (ordered by leverage)

1. **Phase E2 — PDF parity**: cover 0-10, merged accessibility table,
   crime/earthquake/market sections, multi-dest commute, persona conclusion,
   "bolje od X%" line. ~1.5h. Pattern: copy from DOCX, adapt to jsPDF
   primitives (`addText`, `addTable`, `drawScoreBar`, `addSectionTitle`).
2. **Phase E3 — SharedReport parity**: extend `buildShareReportSnapshot.js`
   with new fields, then render in `SharedReportView.js` (HTML/CSS — no
   visual system to mirror, free hand). ~1h.
3. **Sprint 1 — multi-tenant (B2B)**: `Agency` entity, `tenant_id` columns,
   Keycloak roles `agency_admin`/`agent`, isolation middleware,
   self-service registration, white-label PDF (BRAND tokens already
   centralised — feed agency colors at runtime). 3-5 days.
4. **Surface fallback flag** to clients: `IsFallback: true` in
   PointGenericTypedViewModel/PolygonGenericTypedViewModel + frontend
   warning banner.
5. **Refactor**: extract data-extraction helpers from DOCX into
   `utils/reportContent.js` so PDF + Snapshot reuse the same code (already
   discussed but deferred to keep momentum).
6. **DOCX Phase D3**: GUP plan auto-text (NLP-ish — needs source data).
7. **ESLint warnings cleanup** (App.js unused imports, hook deps in several
   components). Suppressed via `ENV CI=false` in frontend Dockerfile.
   Real cleanup is technical debt, not blocking.

## 8. Operational gotchas

### 8.0 Verify a deploy actually happened — do not assume

Twice in one session a change was diagnosed as "not working" when the real
answer was that the container still ran the previous build. Cheap checks:

```bash
# Backend deployed? Must be 401 (FallbackPolicy + [Authorize]), not JSON.
curl -s -o /dev/null -w '%{http_code}\n' \
  https://app.mapzez.com/api/MarketPrice/stats-by-opcina

# Newest backend? stats-overall is a NEW route — 404/empty means old build.
curl -s https://app.mapzez.com/api/MarketPrice/stats-overall?propertyType=stan
```

An anonymous 200 with JSON, or a response lacking `medianPricePerM2`, means the
old image is running. Rebuild explicitly — compose will happily reuse a cached
image:

```bash
docker compose -f docker-compose.mapzez.yml build --no-cache backend && \
docker compose -f docker-compose.mapzez.yml up -d backend
```

Also note the shared report is a **stored snapshot**: fixing generator code
never changes an already-shared link. Generate a new report to see a change.

### 8.1 Frontend Docker build pre-condition
`Fronted/dream-dwell/Dockerfile` sets `ENV CI=false` before `npm run build`.
Without it, CRA 5 in Alpine auto-detects CI and promotes ESLint warnings
to errors. The codebase has many pre-existing warnings — fixing them is
backlog item #7.

### 8.2 Environment file on the production host
Production uses the default **`.env`** in the project root — compose picks it up
automatically. Do NOT pass `--env-file .env.mapzez`; that name appears in older
notes and is wrong. It contains real secrets — never copy back into the repo.

```bash
docker compose -f docker-compose.mapzez.yml up -d
```

Variables the backend needs: `APP_DB_HOST`, `APP_DB_PORT`, `APP_DB_NAME`,
`APP_DB_USER`, `APP_DB_PASSWORD` (see `.env.example`). Postgres runs on the
host, not in compose — `APP_DB_HOST=host.docker.internal` locally.

### 8.3 Reference PDF
`C:/Users/Korisnik/Desktop/Analiza-Ulica-Josipa-Strganca.pdf` — the
original "manually polished" report we are matching against. 134 pages but
real content is ~12. Use `pdftotext -layout -f X -l Y` (pdftoppm not
available). Read tool in this environment can't render it as images.

### 8.4 Pricing benchmark (for product context)
Manual report ~€80–150 individual / €40–80 agency. Reference doc:
"how much should I charge" discussion — keep cover scoring style on the
0–10 scale, NOT 0–100, because the reference report uses 0–10 and that's
the readable format.

## 9. Style guide

- **Comments**: explain *why*, not *what*. The "why" includes what
  alternative was rejected and the reason. See `commuteFor` and
  `extractCrimeFromPoliceAreas` for examples.
- **Helpers over inline copy-paste**. When the same pattern appears 3+
  times, extract.
- **Croatian text in user-visible strings**, English in code/comments.
- **i18n via `t(key, fallback)`** — fallback is always the Croatian text so
  the report still renders if translator missing.
- **Optional chaining + nullish coalescing** liberally — backend response
  shapes vary across hex/api/typed paths.
- **Never delete a `try { } catch { }` silently** — log the catch with
  Serilog (backend) or `console.warn` (frontend).

## 10. When you finish a chunk of work

1. Update §2 (state table) and §7 (backlog).
2. Add a row to §6 if you intentionally left something half-done.
3. Run `node --check` on touched JS files + `dotnet build` on backend.
4. Don't auto-commit; user reviews and commits.

---

_Last refresh: keep this section dated by the agent on each major update._
_Latest update: user-friendly category names plumbed through DOCX/PDF/Shared._
