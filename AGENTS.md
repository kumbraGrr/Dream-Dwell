# DreamDwell — projektni kontekst (AGENTS.md)

> **Dva konteksta postoje, oba vrijede.** Ovaj je kratak i drži tvrda pravila
> (uloge dijelova proizvoda, migracije, gating sekcija, zabrane u solar kodu).
> `AI_CONTEXT.md` je opširan i drži arhitekturu izvještaja, scoring, portabilnost
> i popis skillova. Pročitaj OBA prije prve izmjene; kad se sudare, AGENTS.md je
> jači jer nabraja zabrane.

## Uloge dijelova proizvoda (čuvaj pri svakoj izmjeri)

- **Alat za nas/agentе**: karta (`/map` + Details panel) i Manager (`/manager`) — interni analitički i konfiguracijski alat. Sve interaktivne stvari, editi i postavke žive ovdje.
- **Izvještaji = finalni proizvod za krajnjeg korisnika**: generirani DOCX/PDF. Njihov sadržaj se konfigurira u Manageru (tab "Izvještaj"), ali se NE editira ručno po izvještaju.
- **Shared web izvještaj (`/report/:id`) je javni, read-only i BEZ ikakvih edita** — nikad ne slijedi konfiguraciju sekcija (nema autha za API), nikad mu ne dodavaj kontrole za uređivanje.

## Migracije — OBVEZNO pravilo

- Svaka izmjena baze MORA imati `.sql` datoteku u `backend/Commands/` (idempotentnu: `IF NOT EXISTS` / `OR REPLACE` gdje god ima smisla).
- **Uz svaku migraciju AI mora u chatu ispisati kompletan SQL za ručno izvršavanje** — korisnik ih sam pokreće na bazi (pgAdmin/psql). Nikad ne pretpostavljaj da je migracija već izvršena; EF `EnsureCreated`/automatske migracije se NE koriste.

## Struktura (pazi na nazive mapa!)

- **Frontend**: `Fronted/dream-dwell/` (da, "Fronted" bez "r" — stvarni naziv foldera). CRA + React 18, maplibre-gl preko `react-map-gl/maplibre`.
- **Backend**: `backend/WebApplication1/` — ASP.NET Core, NetTopologySuite, EF. Kontroleri u `Controllers/`, npr. `BuildingsController.cs`.
- **PAZI: `WebApplication1/` sadrži ČETIRI projekta, ne jedan.** `Core/`, `Infrastructure/`, `Business/` i `DreamDwell.Tests/` su zasebni `.csproj`-evi, a `DreamDwell.csproj` ih izričito isključuje (`<Compile Remove="Infrastructure\**" />` itd.). Nova datoteka u `Infrastructure/` **nije** dio weba: ne vidi `DreamDwell.*` (ovisnost ide obrnuto — web → Infrastructure) i nema Web SDK implicitne usinge (`ILoggerFactory`, `Microsoft.Extensions.DependencyInjection`). Kod koji pripada webu ide u `Controllers/`, `Services/`, `Auth/`, `Configuration/` — dakle u korijen `WebApplication1/`.
- **Python prototip sjena** (referenca, ne produkcijski kod): `backend/Scripts/Shadows/` — pvlib + trimesh ray-casting. Web verzija je port tog pristupa.
- **Jedan repozitorij (monorepo)**: frontend i backend više nisu zasebni git repoi. Planovi i zadaće su u `docs/planovi/`, upute za postavljanje u `docs/postavljanje/`, zastarjelo u `docs/arhiva/`. Tajne samo u `.env` (u `.gitignore`), nikad u kod ni dokumente.
- API base: `src/config/api.js` (`REACT_APP_API_URL`, default `http://localhost:5212/api`). Auth: Keycloak bearer (`window.keycloak.token`).

## Mapa — arhitektura

- `src/components/AssetMapRefactored.js` je jedina karta (`/map` ruta u `App.js`). Sve je u jednom DOM stablu (mobile/desktop breakpoint samo mijenja stilove) da se state ne gubi na resize.
- **Unified click flow** (`handleUnifiedMapClick`) — redoslijed prioriteta, poštuj ga kod dodavanja novih klikljivih slojeva:
  1. `solarClickHandlerRef.current(e)` — 3D sjene (klik na OSM zgradu)
  2. config poligoni (queryRenderedFeatures hit-test)
  3. `dd-building-pick` (građevine uz adresu nakon geokoda)
  4. klasteri/POI
  5. `onMapLocationPick` (klik = odabir lokacije)
- Slojevi se pale/gase: brzi gumb u `asset-map-controls-floating` (gore-desno, uvijek vidljiv) + checkbox u `ControlPanel.js` (panel "Opcije"). Stanje perzistentnih slojeva u localStorage (`dd_solar_3d`, `dd_terrain_3d`, `dd_show_coverage_boundary`).
- **3D teren** (interna karta, web izvještaj 3D, kupčev `/analiza`) ide ISKLJUČIVO kroz `components/map/MapTerrain3D.js`. **Ne koristi `terrain` prop iz `react-map-gl`** — 7.1 zove `setTerrain` na svaki `sourcedata` (svaka pločica), a maplibre 4.7 svaki put gradi novi teren → treperenje. Izvor terena je zaseban od hillshade izvora (maplibre to traži). Teren je samo PRIKAZ: sjene i osunčanost računaju se za ravno tlo (u izvještaju piše „bez reljefa").
- Highlight kliknute stavke: `highlight` prop ({lon, lat}) → pulsirajući `dd-map-ping` Marker; postavlja se u `App.js handleItemClick`, gasi nakon ~6.5 s.
- Retci tablice kategorija u Details su klikljivi (`focusCategoryFromSummaryTable`) → prošire kategoriju + zoom na najbliži objekt.

## Solar / sjene / osunčanost

- `src/utils/solarMath.js` — sunčeva pozicija (NOAA low-precision, ~0.1°), sve u browseru, bez backenda. Validirano za Zagreb: 21.12 podne el≈20.7°, ekvinocij 44.5°, ljeto max ≈67.6°.
- **Vizualna sjena** (`buildingShadowPolygons`): Minkowski suma footprinta i pomaka sjene = unija `P`, `P+v` i paralelograma preko "prednjih" ivica. **KRITIČNO: turf 7 `union` mora dobiti `FeatureCollection`, ne niz ni dva argumenta — s krivim pozivom tiho vrati pogrešan poligon.**
- **Test sjenčenja točke** (`pointInBuildingShadow`): egzaktno — segment od točke prema suncu presijeca footprint (`segmentIntersectsRing`). Konkavni (L/T/U) oblici rade ispravno: dvorište L-a nije u sjeni kad zrak prolazi kroz zarez. NIKAD se ne vraćaj na konveksni hull — on "zalije" unutrašnjost L-a.
- Perf: WeakMap cache sjena po (ring, kut) — animacija timelinea treba biti ispod ~50 ms po koraku za 150 zgrada.
- `src/utils/osmBuildings.js` — Overpass `way(around:r,lat,lon)["building"]`, visine: `height` → `building:levels`×3 → default 10 m. Fallback mirror kumi.systems. Max 400 zgrada, radijus ≤600 m.
- `src/components/map/SolarLayer.js` — samostalan sloj: dohvat oko središta karte (250 m), re-fetch na moveend >120 m, timeline (sat + doy slider, presetovi Sada/21.6/21.3/21.12), toplinska karta tla (`computeGroundHeatmap`, debounced 250 ms), exposure kartica (kat/fasada, dnevni profil, mjesečni grafikon).

## Details panel — konvencije

- `src/components/Details.js` je velik (>3700 linija). Napomene (`locationNotesByEntity`) se **obogaćuju kao u izvještaju**: naselje iz `settlements` poligona (jedna bilješka s imenom, ne N trivijalnih), stopa kriminala iz `extractCrimeFromPoliceAreas` (`reportContent.js`; `CRIME_UNIT_VERIFIED=false` — ljestvica nije potvrđena, obavezno napomena), potres iz `extractEarthquakeIntensity`. Prikaz: tablica Kategorija/Napomena, kao izvještaj.
- HR lokalizacija OSM tipova: `BUILDING_TYPE_HR` mapa u Details.js (`building`→Građevina, `house`→Kuća, `apartments`→Stambena zgrada...; `yes` se ne prikazuje).
- Izvještajni generator (izvor istine za wording): `src/utils/detailsDocxGenerator.js` + `reportContent.js` — UI treba biti "kao izvještaj, samo interaktivan".

## Izvještaj — konfiguracija sekcija (Manager → tab "Izvještaj")

- Katalog podnaslova (JEDINI popis ključeva): `src/config/reportSections.js` (~29 ključeva, grupirano po sekcijama 1–5). Ključevi su STABILNI; baza sprema samo override (nema retka = enabled).
- Backend: `ReportSectionSettings` tablica (migracija `backend/Commands/create-report-section-settings.sql`) + `ReportSectionsController` (GET/PUT `/api/ReportSections`, JWT).
- Primjena: `reportContext.js` dohvati `disabledReportSections` Set i prosljeđuje ga OBA generatora. **Details panel na ekranu NE poštuje konfiguraciju** — samo generirani DOCX/PDF (i to samo PDF/DOCX put; shared web report `/report/:id` je javan bez autha pa je NE slijedi).
- **DOCX gating**: heading helperi (`sectionHeading`/`subHeading`/`tertiaryHeading` + lokalni `sec`/`subSec`/`subSubSec`) označe svaki heading s `__ddSec = {key, level}` markerom; `applyReportSectionFilter` na kraju briše blokove onemogućenih ključeva (drop do sljedećeg markera ranga <=). Svaki NOVI heading u generatoru MORA dobiti ključ iz kataloga (ili null = samo granica) — bez markera sadržaj curi u prethodni disabled blok.
- **PDF gating**: imperativni generator — blokovi su omotani s `if (secOn('key'))`; varijable koje se koriste u kasnijim blokovima (npr. `transportCategory`, `riskCategories`, `centerCarMin`) moraju ostati deklarirane izvan gatea.
- Redni brojevi podnaslova ostaju fiksni kad je neki isključen (namjerno — konzistentno citiranje).
- **Planirani gradski zahvati (ključ `planned_projects`, faza D) su samo informativni**: u izvještaj ide SAMO `ReviewStatus = 'prihvaceno'` (`GET /api/PlannedProject/near`), rečenicu slaže model (`utils/plannedProjects.js` → `plannedProjects[].text`, izvor s godinom obavezno), rendereri je samo ispisuju. Ništa od toga ne ulazi u ocjenu dok se ne radi faza E.
- **Sporedne kategorije se skrivaju zastavicom, ne popisom u kodu**: `Categories.ShowInReport` (Manager → Categories). Skrivena kategorija izlazi iz 4.1, najjačih/slabijih i prednosti/nedostataka u sva tri formata; ukupna ocjena se NE mijenja. Rendereri čitaju `reportModel.categoryDisplay.hiddenCategoryIds`, ne metu kategorija.

## Build / lint

- `npm run build` u `Fronted/dream-dwell` — prolazi s postojećim upozorenjima (no-unused-vars u Details.js/App.js, turf source-map šum). Ništa od toga nije blokada.
- Testiranje util modula: privremena `.mjs` skripta u projektu + `node` (ESM importi traže `.js` ekstenziju u putanjama — webpacku ne smeta, nodeu treba). Obriši skriptu nakon testa.

## Backend veze

- `GET /api/Buildings/near` — građevine u radijusu (DB, HTRS96 transformacija).
- `GET /api/Buildings/at-location` — najmanja zgrada koja sadrži točku + `SunExposure` iz precompute GeoJSON (`BuildingSunExposureReader`, konfig `Shadows:PrecomputedBuildingsJsonPath`).
