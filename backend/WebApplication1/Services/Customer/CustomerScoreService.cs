using Core.Configuration;
using Business.Services.Geom;
using Core.Geo;
using Core.Infrastructure.Data.Models;
using Core.Models.Generic;
using Core.Services.DataServices;
using DreamDwell.Controllers;
using Microsoft.Extensions.Caching.Memory;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO;
using Serilog;

namespace DreamDwell.Services.Customer;

/// <summary>
/// Gradi ULAZ za kupčevu ocjenu lokacije iz baze — ono isto što bi interni alat
/// poslao s klijenta, samo server-side (PLAN-analiza-v2, BLOK 2).
///
/// ZAŠTO UOPĆE POSTOJI
/// ───────────────────
/// Ranije je frontend za <c>/analiza</c> slao POI-je iz odgovora
/// <c>Config/get-points</c> — a taj je odgovor već filtriran po sekcijama koje
/// je kupac platio (<c>ICustomerCategoryFilter</c>). Kategorija bez poslanih
/// POI-ja ulazila je u izračun kao ODSUTNA, pa je ista adresa dobivala drugu
/// ocjenu ovisno o paketu. Ulaz kroz preglednik ne može istovremeno biti
/// nefiltriran (kupac ne smije vidjeti sve POI-je) i potpun (ocjena mora biti
/// nad svime) — dvije zahtjeva koje nijedan payload iz zahtjeva ne zadovoljava.
/// Zato se ulaz gradi ovdje, nad NEFILTRIRANIM podacima, a filtrira se samo
/// izlaz (u <c>ScienceScoreCalculator</c>-u, po retku kao i uvijek).
///
/// PARITET S KARTOM
/// ─────────────────
/// Ovo je zrcalo lanca <c>ConfigController.GetPoints/GetPolygons</c> →
/// <c>SearchBox.js</c> (reprojekcija + spljošteni markeri) →
/// <c>ScoreResults.js</c> (grupiranje u pointPois/polygonPois). Svako odstupanje
/// od tog lanca tiho mijenja brojku na jednoj strani — zato ovdje stoje i
/// naizgled čudne odluke (npr. centroid kao prosjek VRHOVA prstena, a ne NTS
/// centroid; <c>ContainsLocation</c> na razini grupe), uz napomenu odakle
/// dolaze. Ako se gore navedeni kod mijenja, ovaj se mora mijenjati s njim.
///
/// TLOCRT ZGRADE
/// ─────────────
/// Ova je ograda uklonjena. Ranije je pisalo „kupac nema tlocrt, pa test ide po
/// TOČKI" — a karta je isti test radila preklapanjem ≥ 50 %, pa je ista adresa
/// dobivala dvije ocjene. Sada: tlocrt koji pozivatelj pošalje ima prednost, a
/// kad ga nema, <see cref="IBuildingFootprintResolver"/> nađe najmanju građevinu
/// koja sadrži točku. Nema građevine (ili je zastavica
/// <c>Scoring:ResolveBuildingFootprintWhenMissing</c> ugašena) → pada na točku,
/// kao prije.
/// </summary>
public interface ICustomerScoreService
{
    /// <summary>
    /// Potpuni ulaz za <c>ScienceScoreCalculator</c>: POI točke i poligoni oko
    /// lokacije iz konfiguriranih slojeva, bez ikakvog filtriranja po sekcijama.
    /// </summary>
    /// <param name="buildingGeometry">
    /// GeoJSON tlocrta zgrade, ili null. Kad je zadan, sadržavanje zone računa se
    /// preklapanjem ≥ 50 % umjesto točkom — v. implementaciju. Kad NIJE zadan,
    /// tlocrt se traži u bazi (<see cref="IBuildingFootprintResolver"/>), pa
    /// ekran bez odabira zgrade daje isti broj kao karta s odabirom.
    /// </param>
    Task<ScoreCalculationFromDataRequest> BuildRequestAsync(
        double lat, double lon, string? buildingGeometry = null, CancellationToken ct = default);
}

public class CustomerScoreService : ICustomerScoreService
{
    private readonly IConfigurationService _configurationService;
    private readonly IBuildingFootprintResolver _footprintResolver;
    private readonly IMemoryCache _cache;
    private readonly bool _resolveFootprintWhenMissing;
    private readonly TimeSpan _inputCacheTtl;

    public CustomerScoreService(
        IConfigurationService configurationService,
        IBuildingFootprintResolver footprintResolver,
        IMemoryCache cache,
        IConfiguration configuration)
    {
        _configurationService = configurationService;
        _footprintResolver = footprintResolver;
        _cache = cache;
        // Zastavica, ne grana u kodu: grad bez tablice građevina mora moći ovo
        // ugasiti bez izmjene koda (config-over-code).
        _resolveFootprintWhenMissing =
            configuration.GetValue("Scoring:ResolveBuildingFootprintWhenMissing", true);
        _inputCacheTtl = TimeSpan.FromSeconds(
            Math.Max(0, configuration.GetValue("Scoring:InputCacheSeconds", 300)));
    }

    /// <summary>
    /// Ključ sastavljenog ulaza. Zaokruživanje na 6 decimala (~11 cm) je tu da
    /// isti klik ne promaši sam sebe zbog šuma u zadnjoj znamenki.
    ///
    /// Tlocrt ulazi u ključ jer mijenja sadržavanje zona: ista koordinata s
    /// tlocrtom i bez njega su DVA različita ulaza. Server-razriješen tlocrt
    /// ovisi samo o koordinati, pa mu je oznaka konstantna.
    /// </summary>
    private static string InputCacheKey(double lat, double lon, string? clientGeoJson) =>
        $"score-input|{lat:F6}|{lon:F6}|" +
        (string.IsNullOrWhiteSpace(clientGeoJson)
            ? "server"
            : clientGeoJson.GetHashCode().ToString());

    /// <summary>
    /// Plitka kopija — POI liste se dijele (nizvodno se samo čitaju), ali
    /// gornji objekt NE. <c>ScoreController.ScoreForLocation</c> na njega piše
    /// <c>CategoryOverrides</c>/<c>CategoryImportance</c>; da se dijelio,
    /// klizači jednog zahtjeva curili bi u drugi, a to je gora greška od one
    /// koju keš rješava.
    /// </summary>
    private static ScoreCalculationFromDataRequest Clone(ScoreCalculationFromDataRequest r) => new()
    {
        Location = r.Location,
        PointPois = r.PointPois,
        PolygonPois = r.PolygonPois,
        QueriedCategoryIds = r.QueriedCategoryIds,
        ConfiguredCategoryIds = r.ConfiguredCategoryIds,
        FootprintSource = r.FootprintSource,
    };

    /// <param name="buildingGeometry">
    /// GeoJSON tlocrta odabrane zgrade, ili null. Kad je zadan, sadržavanje zone
    /// računa se preklapanjem poligon-na-poligon (≥ 50 %) umjesto točkom —
    /// isto pravilo koje rabi `/api/Config/get-polygons`. Bez toga je klik uz
    /// rub zgrade znao pasti u susjednu zonu, pa je ista adresa dobivala
    /// različitu ocjenu na `/map` i na `/analiza`.
    /// </param>
    public async Task<ScoreCalculationFromDataRequest> BuildRequestAsync(
        double lat, double lon, string? buildingGeometry = null, CancellationToken ct = default)
    {
        /* ZAŠTO KEŠ, I ZAŠTO BAŠ OVDJE
           ────────────────────────────
           Sastavljanje ulaza je SKUPO: 15-minutna izokrona (HTTP na Valhallu) +
           jedan prostorni upit po konfiguriranoj tablici. Dok je ovo hranilo
           samo kupčevu analizu — jednom po plaćenoj analizi — cijena se nije
           vidjela.

           Onda su na isti put došli i karta i ekran za ugađanje. Ugađanje
           preračunava SVE prikvačene lokacije na svaki pomak klizača
           (`ScoreTuner.recalcAll`, Promise.all), pa je jedan pomak značio
           N punih sastavljanja ulaza. Rezultat je bio iscrpljen pool veza
           (100) i zahtjevi od 50 s.

           Ono što klizač mijenja su TEŽINE, ne POI-ji. Ulaz je za istu
           koordinatu isti, pa se smije podijeliti. Time ekran za ugađanje
           vraća staro svojstvo „POI-ji se dohvaćaju jednom po lokaciji", a da
           izračun i dalje ide jednim putem.

           ⚠ Keširaju se SAMO POI-ji i zastavice slojeva. Težine kategorija NISU
           ovdje — `ScienceScoreCalculator` ih čita svježe iz baze na svaki
           zahtjev, pa „Primijeni" u Manageru djeluje odmah. Zastarjeti mogu
           samo promjene KONFIGURACIJE SLOJEVA, i to najviše
           `Scoring:InputCacheSeconds`. */
        var cacheKey = InputCacheKey(lat, lon, buildingGeometry);
        if (_inputCacheTtl > TimeSpan.Zero &&
            _cache.TryGetValue<ScoreCalculationFromDataRequest>(cacheKey, out var cached) &&
            cached != null)
        {
            return Clone(cached);
        }

        var built = await BuildRequestUncachedAsync(lat, lon, buildingGeometry, ct);

        if (_inputCacheTtl > TimeSpan.Zero)
        {
            // Rast je ograničen APSOLUTNIM istekom, ne veličinom: `AddMemoryCache()`
            // je bez `SizeLimit`, pa bi `Size` bio tiho zanemaren i komentar bi
            // lagao. Ulaz je velik (stotine POI-a) — ako ovo ikad postane
            // problem, rješenje je `SizeLimit`, ne duži TTL.
            _cache.Set(cacheKey, built, new MemoryCacheEntryOptions
            {
                AbsoluteExpirationRelativeToNow = _inputCacheTtl,
            });
        }

        return Clone(built);
    }

    private async Task<ScoreCalculationFromDataRequest> BuildRequestUncachedAsync(
        double lat, double lon, string? buildingGeometry, CancellationToken ct)
    {
        var location = new CoordinateModel { Lat = lat, Lon = lon };
        var (footprintHtrs96, centroidHtrs96) =
            Core.Geo.PolygonOverlap.TryParseBuildingFootprint(buildingGeometry);

        // Klijent nije poslao tlocrt (kupac upisuje adresu; ekran za ugađanje
        // nema odabir zgrade). Bez ovoga bi ta dva puta odgovarala na „sadrži li
        // zona lokaciju" po TOČKI, a karta po preklapanju ≥ 50 % — što je za
        // zonske slojeve razlika između udaljenosti 0 i stvarne, dakle razlika u
        // ocjeni za istu adresu (NALAZ-cetiri-ocjene.md).
        //
        // Geometrija iz baze je VEĆ u HTRS96, pa namjerno ne ide kroz
        // TryParseBuildingFootprint — taj put parsira GeoJSON u WGS84 i vraćao
        // bi je istim krugom natrag.
        var footprintSource = footprintHtrs96 != null ? "client" : "none";
        if (footprintHtrs96 == null && _resolveFootprintWhenMissing)
        {
            var (resolved, resolvedCentroid) =
                await _footprintResolver.TryResolveHtrs96Async(lat, lon, ct);
            if (resolved != null)
            {
                footprintHtrs96 = resolved;
                centroidHtrs96 = resolvedCentroid;
                footprintSource = "resolved";
            }
        }

        // Jedna linija po izračunu — najbrži put do odgovora zašto se dva ekrana
        // razilaze je vidjeti je li jedan računao s tlocrtom, a drugi bez.
        Log.Information(
            "score input: lokacija ({Lat:F5}, {Lon:F5}), tlocrt {FootprintSource}",
            lat, lon, footprintSource);

        // Jedna izokrona za sve — GetPoints i GetPolygons je svaki računali
        // svoju, ali iz istog upita Valhalla vraća isti odgovor za isto
        // ishodište, pa je jedan poziv ekvivalentan i jeftiniji.
        var searchWkt = await ResolveSearchPolygonAsync(location, "pedestrian", 15);

        var categories = await _configurationService.GetAllCategories();
        var categoryById = categories.ToDictionary(c => c.Id, c => c);

        // Kategorije čiji je sloj STVARNO upitan (B2 zadaće „odsutna kategorija
        // ne ulazi u ocjenu"): razlikuje „sloj vraća nula redaka" (odsutnost
        // sadržaja — smije se kazniti po PenalizeAbsence) od „upit je pao /
        // tablica ne postoji" (izostanak podatka — nikad se ne kažnjava, jer bi
        // kupčev paket time mijenjao ocjenu). Puni se dolje, uz svaki put
        // dohvata; upravo zato što grupa s nula točaka NE ide u PointPois
        // (zrcalo ScoreResultsa), ovo je jedini način da kalkulator razlikuje.
        var queriedCategoryIds = new HashSet<int>();

        // Zadatak A, A2 — treće stanje: kategorije koje imaju KONFIGURACIJU.
        // Kategorija bez konfiguracije ne može ništa vratiti — njezina
        // odsutnost je rupa u postavkama, ne nalaz o lokaciji, pa ne ide na
        // kupčev popis „provjereno, nema". Računa se prije upita: postojanje
        // konfiguracije ništa ne govori o rezultatu upita.
        var configuredCategoryIds = new HashSet<int>();

        var request = new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = lat, Longitude = lon },
            PointPois = await BuildPointGroupsAsync(location, searchWkt, categoryById, queriedCategoryIds, configuredCategoryIds, ct),
            PolygonPois = await BuildPolygonGroupsAsync(location, searchWkt, categoryById, queriedCategoryIds, configuredCategoryIds, footprintHtrs96, centroidHtrs96, ct),
            QueriedCategoryIds = queriedCategoryIds,
            ConfiguredCategoryIds = configuredCategoryIds,
            // Ne ulazi u račun — putuje do odgovora da se kasnije zna po čemu
            // je brojka nastala (v. ScienceScoreResponse.FootprintSource).
            FootprintSource = footprintSource,

            // DistanceDecayFactor i CategoryImportance NAMJERNO ostaju null:
            // • calculate-science decay ne čita iz zahtjeva — dolazi iz
            //   kategorija (ScienceBasedScoring.ResolveParams), pa ga ni karta
            //   zapravo ne šalje ničemu korisnom;
            // • importance su klizači internog analitičara na karti. Kupac ne
            //   smije podešavati krivulju ocjene koju kupuje (PLAN 2c). Kupčeva
            //   ocjena jednaka je ocjeni s karte dok analitičar nije dirao
            //   klizače — svjesno prihvaćena posljedica.
        };
        return request;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // TOČKE — zrcalo ConfigController.GetPoints + ScoreResults.js
    // ─────────────────────────────────────────────────────────────────────────

    private async Task<List<PointPoiGroup>> BuildPointGroupsAsync(
        CoordinateModel location,
        string searchWkt,
        Dictionary<int, Categories> categoryById,
        HashSet<int> queriedCategoryIds,
        HashSet<int> configuredCategoryIds,
        CancellationToken ct)
    {
        var allEntities = (await _configurationService.GetAllTypedPoints()).ToList();

        // Konfigurirane kategorije — ZA SVE entitete (A2): postojanje
        // konfiguracije je nezavisno od toga je li upit uspio.
        foreach (var e in allEntities)
        {
            if (e.CategoryId is > 0 && !e.IsInformationOnly)
                configuredCategoryIds.Add(e.CategoryId.Value);
        }

        // Po konfiguriranoj tablici JEDAN upit (zrcalo GetPoints, uključujući
        // fallback na POI_fresh kad konfigurirana tablica ne postoji).
        const string fallbackTable = "POI_fresh";
        var existingTables = await _configurationService.GetExistingTableNames();
        HashSet<string>? fallbackColumns = null;

        var pointsByConfiguredTable = new Dictionary<string, List<PointGenericConfigTypedModel>>(StringComparer.Ordinal);

        foreach (var entity in allEntities.DistinctBy(x => x.TableName))
        {
            try
            {
                var allColumns = allEntities
                    .Where(x => x.TableName == entity.TableName)
                    .SelectMany(x => x.ColumnNames)
                    .Distinct()
                    .ToList();

                var effectiveTable = entity.TableName;
                var effectiveColumns = allColumns;
                var effectiveTypeColumn = entity.TypeColumn ?? "";

                if (!existingTables.Contains(entity.TableName))
                {
                    if (!existingTables.Contains(fallbackTable))
                    {
                        Log.Warning(
                            "customer/score: configured table {Table} does not exist and fallback {Fallback} is unavailable — skipping layer",
                            entity.TableName, fallbackTable);
                        continue;
                    }

                    fallbackColumns ??= await _configurationService.GetTableColumns(fallbackTable);
                    effectiveTable = fallbackTable;
                    effectiveColumns = allColumns.Where(c => fallbackColumns.Contains(c)).ToList();
                    if (effectiveColumns.Count == 0)
                        effectiveColumns = new List<string> { "name" };
                    effectiveTypeColumn =
                        !string.IsNullOrWhiteSpace(entity.TypeColumn) && fallbackColumns.Contains(entity.TypeColumn)
                            ? entity.TypeColumn
                            : "fclass";
                }

                var query = _configurationService.BuildTypedQuery(effectiveTable, effectiveColumns, effectiveTypeColumn);
                var pointsInPolygon = await _configurationService.GetTypedWithinPolygon(searchWkt, query, effectiveTypeColumn);

                pointsByConfiguredTable[entity.TableName] = pointsInPolygon;
            }
            catch (Exception ex)
            {
                Log.Error(ex, "customer/score: failed to query table {Table}; this layer will be missing from scoring input",
                    entity.TableName);
            }
        }

        // Vrijednosti tipa koje je neka posvećena konfiguracija "prigrabila" —
        // ostale konfiguracije te točke gube (zrcalo GetPoints).
        var claimedFclasses = allEntities
            .Where(e => e.OverridesGenericFclasses?.Count > 0)
            .SelectMany(e => e.OverridesGenericFclasses!)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        // ScoreResults: grupe po CategoryId; zastavice nosi PRVA konfiguracija
        // te kategorije koja ima bar jednu točku (frontend: `categoryMap[categoryId]`
        // se stvara pri prvom markeru). Iteracija ide redom konfiguracija —
        // isti redoslijed koji je frontend dobio u odgovoru get-points.
        var groups = new Dictionary<int, PointPoiGroup>();

        foreach (var entity in allEntities)
        {
            // ScoreResults: `if (categoryId == null) return;` i information-only
            // slojevi ne ulaze u ocjenjivanje.
            if (entity.CategoryId == null || entity.CategoryId <= 0) continue;
            if (entity.IsInformationOnly) continue;

            if (!pointsByConfiguredTable.TryGetValue(entity.TableName, out var tablePoints))
            {
                // Upit za ovu tablicu je PAO (ili tablica i fallback ne postoje)
                // — kategorija NIJE upitana: odsutnost njezinih točaka jest
                // IZOSTANAK PODATKA, ne nalaz o lokaciji (B2). Ne ide ni u
                // QueriedCategoryIds, pa je kalkulator nikad ne kažnjava.
                continue;
            }

            // Sloj je upitan i odgovorio — bilo s nula, bilo s tisuću redaka.
            // Kategorija od sada SMije biti kažnjena za prazninu (ako operater
            // postavi PenalizeAbsence), jer je praznina stvarna.
            queriedCategoryIds.Add(entity.CategoryId.Value);

            List<PointGenericConfigTypedModel> typedPoints;
            // ISTI izvod koji rabi i `get-points`. Dvije verzije značile bi da
            // ocjena broji drukčije nego što karta crta — a to je razlika koju
            // kupac vidi kao proturječje u istom dokumentu.
            typedPoints = ConfigurationPointFilter.Apply(entity, tablePoints);

            if (claimedFclasses.Count > 0 && (entity.OverridesGenericFclasses == null || entity.OverridesGenericFclasses.Count == 0))
            {
                typedPoints = typedPoints
                    .Where(p => string.IsNullOrEmpty(p.Type) || !claimedFclasses.Contains(p.Type))
                    .ToList();
            }

            if (typedPoints.Count == 0) continue;

            var cid = entity.CategoryId.Value;
            if (!groups.TryGetValue(cid, out var group))
            {
                categoryById.TryGetValue(cid, out var category);
                groups[cid] = group = new PointPoiGroup
                {
                    CategoryId = cid,
                    CategoryName = CategoryDisplay.GetDisplayName(category, entity.TableName),
                    // SearchBox: `includeInTotals: element.includeInTotals !== false`.
                    IncludeInTotals = entity.IncludeInTotals,
                    IsInformationOnly = entity.IsInformationOnly,
                    Pois = new List<PointPoiData>(),
                };
            }

            foreach (var p in typedPoints)
            {
                if (p?.Geometry == null) continue;
                try
                {
                    // SearchBox reprojicira HTRS96 → WGS84 (proj4); ovdje isti
                    // posao radi TransformService. Točka koja se ne da
                    // reprojicirati se preskače — u frontendu bi imala NaN
                    // koordinate i pala na `!item.reprojectedY` filter.
                    var wgs = TransformService.TransformHTRS96ToWgs84(p.Geometry);
                    group.Pois!.Add(new PointPoiData
                    {
                        Latitude = wgs.Y,
                        Longitude = wgs.X,
                        ReprojectedY = wgs.Y,
                        ReprojectedX = wgs.X,
                    });
                }
                catch (Exception ex)
                {
                    Log.Debug(ex, "customer/score: točka bez upotrebljive geometrije preskočena ({Table})", entity.TableName);
                }
            }
        }

        return groups.Values.Where(g => g.Pois is { Count: > 0 }).ToList();
    }

    // ─────────────────────────────────────────────────────────────────────────
    // POLIGONI — zrcalo ConfigController.GetPolygons + SearchBox + ScoreResults
    // ─────────────────────────────────────────────────────────────────────────

    private async Task<List<PolygonPoiGroup>> BuildPolygonGroupsAsync(
        CoordinateModel location,
        string searchWkt,
        Dictionary<int, Categories> categoryById,
        HashSet<int> queriedCategoryIds,
        HashSet<int> configuredCategoryIds,
        Geometry? footprintHtrs96,
        Point? centroidHtrs96,
        CancellationToken ct)
    {
        var allEntities = (await _configurationService.GetAllTypedAreas()).ToList();

        foreach (var e in allEntities)
        {
            if (e.CategoryId is > 0 && !e.IsInformationOnly)
                configuredCategoryIds.Add(e.CategoryId.Value);
        }

        // Jedan upit po (tablica, stupci) — searchWkt je zajednički (zrcalo
        // GetPolygons cachea; krug pokrivenosti nije potreban, služi samo za
        // coveragePercent koji ne ulazi u ocjenu).
        var polygonCache = new Dictionary<string, List<PolygonGenericConfigTypedModel>>(StringComparer.Ordinal);

        var uniqueQuerySpecs = allEntities
            .GroupBy(e => PolygonQueryCacheKey(e.TableName, searchWkt, e.ColumnNames))
            .Select(g => g.First())
            .ToList();

        foreach (var entity in uniqueQuerySpecs)
        {
            try
            {
                var query = _configurationService.BuildPolygonQuery(entity.TableName, entity.ColumnNames, entity.TypeColumn ?? "");
                var polygonsInPolygon =
                    await _configurationService.GetTypedPolygonsWithinPolygon(searchWkt, query, entity.TypeColumn ?? "");
                polygonCache[PolygonQueryCacheKey(entity.TableName, searchWkt, entity.ColumnNames)] = polygonsInPolygon;
            }
            catch (Exception ex)
            {
                Log.Error(ex, "customer/score: failed to query table {Table}; this layer will be missing from scoring input",
                    entity.TableName);
            }
        }

        var claimedFclassesPolygons = allEntities
            .Where(e => e.OverridesGenericFclasses?.Count > 0)
            .SelectMany(e => e.OverridesGenericFclasses!)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        // SearchBox → ScoreResults: grupa je (kategorija, tablica, onlyCount);
        // zastavice nose prvi poligon grupe.
        var groups = new Dictionary<string, PolygonPoiGroup>(StringComparer.Ordinal);

        var pointWgs84 = new Point(location.Lon, location.Lat) { SRID = 4326 };
        var pointHtrs96 = TransformService.TransformWgs84ToHTRS96(pointWgs84);

        foreach (var entity in allEntities)
        {
            // ScoreResults: `if (categoryId == null) return;`, information-only
            // i note-only stubovi (oni nemaju geometriju) ne ulaze.
            if (entity.CategoryId == null || entity.CategoryId <= 0) continue;
            if (entity.IsInformationOnly) continue;

            if (!polygonCache.TryGetValue(PolygonQueryCacheKey(entity.TableName, searchWkt, entity.ColumnNames), out var allPolygonsForTable))
            {
                // Upit za ovaj sloj je PAO — izostanak podatka, ne nalaz (B2).
                // Kategorija ne ide u QueriedCategoryIds; v. točke iznad.
                allPolygonsForTable = new List<PolygonGenericConfigTypedModel>();
            }
            else
            {
                queriedCategoryIds.Add(entity.CategoryId.Value);
            }

            List<PolygonGenericConfigTypedModel> typedPolygons;
            if (string.IsNullOrWhiteSpace(entity.TypeColumn) ||
                entity.TypeValues == null ||
                (entity.TypeValues.Count == 1 && entity.TypeValues[0] == null))
            {
                typedPolygons = allPolygonsForTable.ToList();
            }
            else
            {
                typedPolygons = allPolygonsForTable
                    .Where(y => entity.TypeValues.Any(tv => string.Equals(tv, y.Type, StringComparison.OrdinalIgnoreCase)))
                    .ToList();
            }

            if (claimedFclassesPolygons.Count > 0 && (entity.OverridesGenericFclasses == null || entity.OverridesGenericFclasses.Count == 0))
            {
                typedPolygons = typedPolygons
                    .Where(p => string.IsNullOrEmpty(p.Type) || !claimedFclassesPolygons.Contains(p.Type))
                    .ToList();
            }

            categoryById.TryGetValue(entity.CategoryId.Value, out var categoryForEntity);
            // Zastavica konfiguracije ima prednost; kategorija je samo fallback
            // kad nije postavljena — isto pravilo kao GetPolygons.
            bool effectiveOnlyCountWhenContains = entity.OnlyCountWhenContainsLocation.HasValue
                ? entity.OnlyCountWhenContainsLocation.Value
                : (categoryForEntity?.OnlyCountWhenContainsLocation == true);

            if (effectiveOnlyCountWhenContains)
            {
                typedPolygons = typedPolygons
                    .Where(p =>
                        p.Geometry != null &&
                        PolygonContainsLocation(p.Geometry, footprintHtrs96, centroidHtrs96, pointWgs84, pointHtrs96))
                    .ToList();
            }

            if (typedPolygons.Count == 0) continue;

            var groupKey = GroupKey(entity.CategoryId.Value, entity.TableName, effectiveOnlyCountWhenContains);
            if (!groups.TryGetValue(groupKey, out var group))
            {
                groups[groupKey] = group = new PolygonPoiGroup
                {
                    CategoryId = entity.CategoryId.Value,
                    CategoryName = CategoryDisplay.GetDisplayName(categoryForEntity, entity.TableName),
                    OnlyCountWhenContainsLocation = effectiveOnlyCountWhenContains,
                    // SearchBox: `includeInTotals: element.includeInTotals !== false`.
                    IncludeInTotals = entity.IncludeInTotals,
                    IsInformationOnly = entity.IsInformationOnly,
                    // ScoreResults: broj > 0 ili null — ne 0.
                    AnalysisRadiusMeters = entity.AnalysisRadiusMeters is > 0 ? entity.AnalysisRadiusMeters : null,
                    Polygons = new List<PolygonPoiData>(),
                };
            }

            foreach (var poly in typedPolygons)
            {
                if (poly?.Geometry == null) continue;

                // SearchBox: vanjski prsten (Polygon → prvi; MultiPolygon →
                // prvi poligonov prvi), reprojiciran u WGS84.
                var ring = ExteriorRingWgs84(poly.Geometry);
                if (ring == null || ring.Count < 3) continue;

                // ScoreResults: centroid = aritmetička sredina SVIH vrhova
                // prstena (uključujući zatvarajući vrh), prva točka = prvi vrh.
                double sumLat = 0, sumLon = 0;
                foreach (var c in ring) { sumLon += c.X; sumLat += c.Y; }
                var first = ring[0];

                /* SADRŽAVANJE PO POLIGONU, NE PO KONFIGURACIJI.
                   Ovdje je stajala zastavica konfiguracije („bilo koji poligon
                   sadrži lokaciju") na SVAKOM poligonu. `ScienceScoreCalculator`
                   poligonu koji sadrži lokaciju daje udaljenost 0 — pa je jedan
                   poligon oko adrese proglasio SVE poligone sloja u dometu
                   sadržajima „ispod nosa", saturacija se popunila i kategorija je
                   dobila 10/10 uz najbliži stvarni objekt na ~950 m (Korajca 37:
                   bankomati, javne usluge, smještaj). Karta (GetPolygons) i dalje
                   šalje zastavicu za cijeli sloj — ondje služi prikazu i
                   napomenama, a ne udaljenosti. */
                bool thisContains = PolygonContainsLocation(
                    poly.Geometry, footprintHtrs96, centroidHtrs96, pointWgs84, pointHtrs96);

                group.Polygons!.Add(new PolygonPoiData
                {
                    CenterLon = sumLon / ring.Count,
                    CenterLat = sumLat / ring.Count,
                    FirstLon = first.X,
                    FirstLat = first.Y,
                    ContainsLocation = thisContains,
                });
            }
        }

        return groups.Values.Where(g => g.Polygons is { Count: > 0 }).ToList();
    }

    /// <summary>
    /// Vanjski prsten geometrije u WGS84 (lon, lat), ili null kad ga nema.
    /// MultiPolygon daje prvi poligonov prsten — SearchBox čita
    /// <c>polygonCoords[0][0]</c>, ništa više.
    /// </summary>
    private static List<Coordinate>? ExteriorRingWgs84(Geometry geometry)
    {
        Polygon? polygon = geometry switch
        {
            Polygon p => p,
            MultiPolygon mp => mp.GetGeometryN(0) as Polygon,
            _ => null,
        };
        if (polygon == null || polygon.IsEmpty) return null;

        var source = polygon.Shell.Coordinates;
        if (source.Length < 3) return null;

        var ring = new List<Coordinate>(source.Length);
        foreach (var coord in source)
        {
            try
            {
                var wgs = TransformService.TransformHTRS96ToWgs84(new Point(coord.X, coord.Y));
                ring.Add(new Coordinate(wgs.X, wgs.Y));
            }
            catch (Exception ex)
            {
                Log.Debug(ex, "customer/score: vrh prstena se ne da reprojicirati — preskočen");
            }
        }
        return ring;
    }

    /// <summary>
    /// Delegira na <see cref="Core.Geo.PolygonOverlap.ContainsLocation"/> — ISTO
    /// pravilo koje rabi `/api/Config/get-polygons`.
    ///
    /// Do 6. 9. 2026. je ovdje stajala osiromašena inačica (samo točka u
    /// poligonu) uz komentar „kupčeva analiza nema tlocrt". Sada ga ima:
    /// `BuildRequestAsync` prima `buildingGeometry`. Time `/map`, `/analiza` i
    /// ekran za ugađanje odgovaraju na „sadrži li zona ovu lokaciju" istim
    /// kodom — što je bio uvjet da uopće daju istu ocjenu.
    /// </summary>
    private static bool PolygonContainsLocation(
        Geometry configPolygon,
        Geometry? footprintHtrs96,
        Point? centroidHtrs96,
        Point pointWgs84,
        Point pointHtrs96)
        => Core.Geo.PolygonOverlap.ContainsLocation(
            configPolygon, footprintHtrs96, centroidHtrs96, pointWgs84, pointHtrs96,
            TransformService.TransformHTRS96ToWgs84);

    /// <summary>Zrcalo ConfigController.PolygonQueryCacheKey — isti ključ, isti smisao.</summary>
    private static string PolygonQueryCacheKey(string tableName, string searchWkt, List<string>? columnNames)
    {
        var cols = columnNames is { Count: > 0 }
            ? string.Join('\u001e', columnNames)
            : "";
        return $"{tableName}\0{searchWkt}\0{cols}";
    }

    private static string GroupKey(int categoryId, string tableName, bool onlyCount) =>
        $"{categoryId}\0{tableName}\0{(onlyCount ? 1 : 0)}";

    /// <summary>
    /// Zrcalo ConfigController.ResolveSearchPolygonAsync: 15-minutna pješačka
    /// izokrona, uz degradaciju na krug od 1 km kad Valhalla padne — bolje
    /// blizu točan ulaz u ocjenu nego nikakav.
    /// </summary>
    private async Task<string> ResolveSearchPolygonAsync(CoordinateModel location, string costing, int minutes)
    {
        try
        {
            return await _configurationService.GetPolygonWkt(location, costing, minutes);
        }
        catch (Exception ex)
        {
            Log.Warning(
                ex,
                "customer/score: routing engine failed for {Costing} {Minutes}-min isochrone at ({Lat}, {Lon}); degrading to {RadiusMeters} m HTRS96 circle",
                costing, minutes, location.Lat, location.Lon, 1000);
            var fallbackCircle = TransformService.CreateCircleHtrs96(location.Lon, location.Lat, 1000);
            return new WKTWriter().Write(fallbackCircle);
        }
    }
}
