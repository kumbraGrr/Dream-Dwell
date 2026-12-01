using Core.Configuration;
using Core.Geo;
using Core.Models.Generic;
using Core.Services.DataServices;
using Core.Infrastructure.Data.Models;
using DreamDwell.ViewModels;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO;
using Business.Services.Geom;
using DreamDwell.Auth;
using DreamDwell.Services;
using DreamDwell.Services.Customer;
using Serilog;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
// Kupčev token prolazi skupa s internim JWT-om. Dopušteno SAMO zato što
// kategorije u odgovorima prolaze kroz ICustomerCategoryFilter (brava na
// retcima) — bez toga bi ovdje kupcu izašlo sve.
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
[RequiresAnalysis]
public class ConfigController : ControllerBase
{
    private readonly IConfigurationService _configurationService;
    private readonly ICustomerCategoryFilter _categoryFilter;
    private readonly DreamDwellContext _context;

    public ConfigController(
        IConfigurationService configurationService,
        ICustomerCategoryFilter categoryFilter,
        DreamDwellContext context)
    {
        _configurationService = configurationService;
        _categoryFilter = categoryFilter;
        _context = context;
    }

    /// <summary>
    /// Šifrarnik vrijednosti stupaca. Kvar (npr. migracija još nije pokrenuta
    /// pa tablice nema) ne smije srušiti dohvat poligona — tada se šifre
    /// jednostavno šalju sirove, kao i dosad.
    /// </summary>
    private async Task<ColumnValueLabeler> LoadColumnValueLabelerAsync()
    {
        try
        {
            var rows = await _context.ColumnValueLabels.AsNoTracking().ToListAsync();
            return new ColumnValueLabeler(rows);
        }
        catch (Exception ex)
        {
            Log.Warning(ex, "ColumnValueLabels nije dostupan; šifre se šalju bez naziva");
            return ColumnValueLabeler.Empty;
        }
    }

    /// <summary>
    /// Build the search polygon for a given location and (mode, minutes) cutoff.
    /// On routing engine failure, logs a structured warning and degrades to a
    /// 1 km HTRS96 circle so the request still returns data.
    /// Returning a tuple (wkt, isFallback) lets callers tag the response or
    /// surface the degradation to the client in a future iteration.
    /// </summary>
    private async Task<(string Wkt, bool IsFallback)> ResolveSearchPolygonAsync(
        CoordinateModel location, string costing, int minutes)
    {
        try
        {
            var wkt = await _configurationService.GetPolygonWkt(location, costing, minutes);
            return (wkt, false);
        }
        catch (Exception ex)
        {
            Log.Warning(
                ex,
                "Routing engine failed for {Costing} {Minutes}-min isochrone at " +
                "({Lat}, {Lon}); degrading to {RadiusMeters} m HTRS96 circle. " +
                "Counts/coverage will not match /api/contours/ output until the " +
                "engine recovers.",
                costing, minutes, location.Lat, location.Lon, 1000);
            var fallbackCircle = TransformService.CreateCircleHtrs96(location.Lon, location.Lat, 1000);
            return (new WKTWriter().Write(fallbackCircle), true);
        }
    }

    /// <summary>
    /// Parse the optional building geometry the client may have sent. Returns a
    /// pair (footprintHtrs96, centroidHtrs96) — both null when the field is
    /// empty or unparseable. The footprint is the building polygon transformed
    /// to HTRS96 for fast intersection against config polygons; the centroid is
    /// a fallback "representative point" for callers that can't do
    /// polygon-on-polygon and need a single point.
    ///
    /// Falls back silently (logs at debug level, returns nulls) on any parse
    /// failure so the request still completes using the original lat/lon.
    /// </summary>
    private static (Geometry? Htrs96Footprint, Point? Htrs96Centroid) TryParseBuildingFootprint(string? geoJson)
    {
        if (string.IsNullOrWhiteSpace(geoJson)) return (null, null);
        try
        {
            // Hand-parse the GeoJSON: this project's NetTopologySuite version
            // doesn't ship `GeoJsonReader`, so we read the coordinate arrays
            // directly via System.Text.Json and build NTS Polygons by hand.
            // Only Polygon / MultiPolygon shapes are supported here — those are
            // the only types BuildingsController returns.
            var node = System.Text.Json.Nodes.JsonNode.Parse(geoJson);
            if (node == null) return (null, null);
            var type = node["type"]?.GetValue<string>();
            var coords = node["coordinates"];
            if (string.IsNullOrEmpty(type) || coords == null) return (null, null);

            var gf = NetTopologySuite.NtsGeometryServices.Instance.CreateGeometryFactory(4326);
            Geometry? wgs84 = null;
            if (string.Equals(type, "Polygon", StringComparison.OrdinalIgnoreCase))
            {
                wgs84 = BuildPolygonFromJsonRings(coords.AsArray(), gf);
            }
            else if (string.Equals(type, "MultiPolygon", StringComparison.OrdinalIgnoreCase))
            {
                var polys = new List<Polygon>();
                foreach (var polyNode in coords.AsArray())
                {
                    if (polyNode is null) continue;
                    var p = BuildPolygonFromJsonRings(polyNode.AsArray(), gf);
                    if (p != null && !p.IsEmpty) polys.Add(p);
                }
                if (polys.Count > 0) wgs84 = gf.CreateMultiPolygon(polys.ToArray());
            }
            if (wgs84 == null || wgs84.IsEmpty) return (null, null);

            // TransformService has type-specific overloads; pick the matching one.
            Geometry? htrs = wgs84 switch
            {
                Polygon p      => TransformService.TransformWgs84ToHTRS96(p),
                MultiPolygon m => TransformService.TransformWgs84ToHTRS96(m),
                _              => null,
            };
            if (htrs == null || htrs.IsEmpty) return (null, null);

            var centroid = htrs.Centroid as Point ?? new Point(htrs.Centroid.Coordinate) { SRID = 3765 };
            if (centroid.SRID == 0) centroid.SRID = 3765;
            return (htrs, centroid);
        }
        catch (Exception ex)
        {
            Log.Debug(ex, "Building geometry parse failed; falling back to point-in-polygon");
            return (null, null);
        }
    }

    /// <summary>
    /// GeoJSON Polygon coordinates are an array of linear rings — first is the
    /// outer shell, the rest are holes. Each ring is an array of [lon, lat]
    /// pairs. Builds an NTS Polygon (SRID 4326) from that structure.
    /// </summary>
    private static Polygon? BuildPolygonFromJsonRings(System.Text.Json.Nodes.JsonArray? rings, GeometryFactory gf)
    {
        if (rings == null || rings.Count == 0) return null;
        LinearRing ToRing(System.Text.Json.Nodes.JsonArray pts)
        {
            var coords = new Coordinate[pts.Count];
            for (int i = 0; i < pts.Count; i++)
            {
                var pair = pts[i]!.AsArray();
                double lon = pair[0]!.GetValue<double>();
                double lat = pair[1]!.GetValue<double>();
                coords[i] = new Coordinate(lon, lat);
            }
            // GeoJSON rings must close; if not, close them so NTS accepts the ring.
            if (coords.Length > 0 && !coords[0].Equals2D(coords[^1]))
            {
                var closed = new Coordinate[coords.Length + 1];
                Array.Copy(coords, closed, coords.Length);
                closed[^1] = coords[0];
                coords = closed;
            }
            return gf.CreateLinearRing(coords);
        }
        var shell = ToRing(rings[0]!.AsArray());
        var holes = new List<LinearRing>();
        for (int i = 1; i < rings.Count; i++) holes.Add(ToRing(rings[i]!.AsArray()));
        return gf.CreatePolygon(shell, holes.ToArray());
    }

    /// <summary>
    /// Test whether a config polygon "contains" the searched location.
    ///
    /// When a building footprint is available, uses substantial-overlap
    /// testing (intersection area ≥ 50 % of building area) so that buildings
    /// merely TOUCHING a zone boundary don't get reported as inside it. Without
    /// this guard, the polygon-on-polygon test treats edge contact as
    /// containment (ST_Intersects semantics) and the report shows a building
    /// belonging to 2-3 land-use zones at once.
    ///
    /// Order of preference:
    ///   1. ≥50 % of footprint area falls inside the config polygon (strict).
    ///   2. Footprint centroid is inside the config polygon (handles oddly-
    ///      shaped buildings where area math doesn't quite cross the threshold
    ///      but the visual centre is clearly inside).
    ///   3. Original clicked point falls inside (legacy fallback).
    /// </summary>
    private const double SubstantialOverlapThreshold = 0.5;

    /// <summary>
    /// Koliki dio tlocrta zgrade leži unutar poligona (0–1), ili <c>null</c>.
    ///
    /// Isti račun koji <see cref="PolygonContainsLocation"/> radi i baca nakon
    /// usporedbe s pragom — ovdje se zadržava, jer o njemu ovisi izbor zone s
    /// najvećim preklapanjem i rečenica „60 % M1, 40 % Z1" u informativnim
    /// slojevima.
    /// </summary>
    private static double? PolygonOverlapRatio(Geometry configPolygon, Geometry? footprintHtrs96)
    {
        if (configPolygon == null || footprintHtrs96 == null) return null;
        if (configPolygon.SRID != 3765) return null;
        try
        {
            var footprintArea = footprintHtrs96.Area;
            if (footprintArea <= 0) return null;
            if (!configPolygon.EnvelopeInternal.Intersects(footprintHtrs96.EnvelopeInternal)) return 0.0;
            if (!configPolygon.Intersects(footprintHtrs96)) return 0.0;
            var intersection = configPolygon.Intersection(footprintHtrs96);
            if (intersection == null || intersection.IsEmpty) return 0.0;
            return intersection.Area / footprintArea;
        }
        catch (Exception ex)
        {
            // Omjer je dodatak; njegov kvar ne smije srušiti dohvat poligona.
            Log.Debug(ex, "Izračun preklapanja s tlocrtom nije uspio");
            return null;
        }
    }

    /// <summary>
    /// Delegira na <see cref="Core.Geo.PolygonOverlap.ContainsLocation"/>.
    ///
    /// Tijelo je preseljeno u `Core` 6. 9. 2026. jer je isto pravilo postojalo i
    /// u `CustomerScoreService` — u osiromašenom obliku, samo po točki — pa je
    /// ista adresa davala različitu ocjenu na `/map` i na `/analiza`.
    /// Ovdje ostaje samo omotač, da pozivi u ovoj datoteci ostanu čitljivi.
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

    /// <summary>
    /// Sirove točke svih konfiguriranih tablica unutar poligona (HTRS96 WKT),
    /// ključane po KONFIGURIRANOJ tablici. Isti dohvat za `get-points` i
    /// `car-reach-counts` — dvije kopije bi prije ili kasnije brojale različito.
    /// </summary>
    private async Task<List<PointGenericTypedModel>> LoadPointsInPolygonAsync(
        List<ConfigurationModel> allEntities, string polygonWkt)
    {
        var pointsInPolygonResult = new List<PointGenericTypedModel>();

        // Select distinct tables
        var tablesDistinct = allEntities.DistinctBy(x => x.TableName);

        // Configuration is the source of truth for which tables to query.
        // When a configured table is missing from the database, fall back to the
        // consolidated POI_fresh table (same fclass vocabulary); when even that
        // is unavailable, skip the layer instead of failing the whole endpoint.
        const string fallbackTable = "POI_fresh";
        var existingTables = await _configurationService.GetExistingTableNames();
        HashSet<string>? fallbackColumns = null;

        foreach (var entity in tablesDistinct)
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
                            "get-points: configured table {Table} does not exist and fallback {Fallback} is unavailable — skipping layer",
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

                    Log.Warning(
                        "get-points: configured table {Table} does not exist — falling back to {Fallback} (typeColumn={TypeColumn})",
                        entity.TableName, fallbackTable, effectiveTypeColumn);
                }

                var query = _configurationService.BuildTypedQuery(effectiveTable, effectiveColumns, effectiveTypeColumn);

                var pointsInPolygon = await _configurationService.GetTypedWithinPolygon(polygonWkt, query, effectiveTypeColumn);

                // Key the result by the CONFIGURED table name so downstream per-entity
                // matching keeps working even when data came from the fallback table.
                pointsInPolygonResult.Add(new PointGenericTypedModel() { Points = pointsInPolygon, TableName = entity.TableName });
            }
            catch (Exception ex)
            {
                Log.Error(ex, "get-points: failed to query table {Table}; this layer will be missing from the response",
                    entity.TableName);
            }
        }

        return pointsInPolygonResult;
    }

    [HttpPost("get-points")]
    public async Task<ActionResult<List<PointGenericTypedViewModel>>> GetPoints([FromBody] CoordinateModel location)
    {
        try
        {
            if (location == null)
            {
                return BadRequest(new { error = "Location parameter is required" });
            }

            var allEntities = (await _configurationService.GetAllTypedPoints())
                .ToList();
            
            // Manually load icon and category data since foreign keys aren't set up
            List<Icons> icons = new List<Icons>();
            List<Categories> categories = new List<Categories>();
            
            try
            {
                icons = await _configurationService.GetAllIcons();
            }
            catch (Exception ex)
            {
                Log.Error(ex, "Failed to load icons for config response");
            }
            
            try
            {
                categories = await _configurationService.GetAllCategories();
            }
            catch (Exception ex)
            {
                Log.Error(ex, "Failed to load categories for config response");
            }

            var consting = "pedestrian";
            var time = 15;

            var (polygon, _) = await ResolveSearchPolygonAsync(location, consting, time);

            var pointsInPolygonResult = await LoadPointsInPolygonAsync(allEntities, polygon);

            var tablePoints = new List<PointGenericTypedViewModel>();

            // O(1) lookups — replaces per-entity FirstOrDefault scan over the
            // full icons/categories lists (was O(N×M) per request, where N is
            // configurations and M is icons+categories).
            var iconById = icons.ToDictionary(i => i.Id);
            var categoryById = categories.ToDictionary(c => c.Id);

            // Build the set of fclass/type values that are claimed by dedicated configurations.
            // When a configuration has OverridesGenericFclasses set, it is the authoritative
            // source for those type values; all other configurations will have those values
            // filtered from their results so the dedicated data takes priority.
            var claimedFclasses = allEntities
                .Where(e => e.OverridesGenericFclasses?.Count > 0)
                .SelectMany(e => e.OverridesGenericFclasses!)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            foreach (var entity in allEntities)
            {
                var tableEntities = pointsInPolygonResult.Where(x => x.TableName == entity.TableName);
                var typedPoints = new List<PointGenericConfigTypedModel>();

                // Jedan izvod za prikaz i za ocjenu — v. `ConfigurationPointFilter`.
                var allTablePoints = tableEntities.SelectMany(x => x.Points).ToList();
                typedPoints = ConfigurationPointFilter.Apply(entity, allTablePoints);

                // Sedam konfiguracija nad istom tablicom koje sve vrate sve retke je
                // kvar koji se ne vidi — brojke izgledaju uvjerljivo. Zato trag.
                if (allTablePoints.Count > 0 && typedPoints.Count == 0 &&
                    ConfigurationPointFilter.HasTypeFilter(entity))
                {
                    Log.Warning(
                        "get-points: sloj {Layer} ({Table}) je filtrom sveden na 0 od {Total} redaka — provjeri TypeValues.",
                        entity.UserFriendlyName ?? entity.TableName, entity.TableName, allTablePoints.Count);
                }

                typedPoints = ConfigurationPointFilter.SuppressClaimed(entity, typedPoints, claimedFclasses);

                Icons? icon = null;
                if (entity.IconId.HasValue) iconById.TryGetValue(entity.IconId.Value, out icon);
                Categories? category = null;
                if (entity.CategoryId.HasValue) categoryById.TryGetValue(entity.CategoryId.Value, out category);
                bool containsSearchedLocation = typedPoints.Count > 0;
                string? locationNote = containsSearchedLocation
                    ? (entity.NoteWhenContainsLocation ?? category?.NoteWhenContainsLocation)
                    : (entity.NoteWhenNotContainsLocation ?? category?.NoteWhenNotContainsLocation);
                
                tablePoints.Add(
                    new PointGenericTypedViewModel
                    {
                        TableName = entity.TableName,
                        ColumnNames = entity.ColumnDisplayNames,
                        PointGenericModel = typedPoints,
                        Image = icon?.Image ?? "",
                        CategoryId = entity.CategoryId,
                        CategoryName = CategoryDisplay.GetDisplayName(category, entity.TableName),
                        SemanticTags = category?.SemanticTags,
                        UserFriendlyName = entity.UserFriendlyName,
                        IconId = entity.IconId,
                        ShowToClient = entity.ShowToClient,
                        IncludeInTotals = entity.IncludeInTotals,
                        IsInformationOnly = entity.IsInformationOnly,
                        ContainsSearchedLocation = containsSearchedLocation,
                        LocationNote = locationNote
                    });
            }

            // Brava na retcima: kategorija ugašene sekcije ne izlazi iz servera
            // (interni JWT prolazi neoštećeno — FilterAsync to rješava).
            tablePoints = await _categoryFilter.FilterAsync(
                tablePoints,
                vm => vm.CategoryId.HasValue && categoryById.TryGetValue(vm.CategoryId.Value, out var c)
                    ? c.SemanticTags
                    : null,
                User.CustomerTokenId());

            return Ok(tablePoints);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "GetPoints failed at ({Lat}, {Lon})", location?.Lat, location?.Lon);
            // Don't echo ex.Message back — leak risk in prod. The global
            // exception middleware will rewrite this to a ProblemDetails
            // payload with a trace id; the client gets a stable contract.
            return StatusCode(500, new { error = "Internal server error" });
        }
    }

    public class CarReachCountDto
    {
        public int CategoryId { get; set; }
        public int? Min5 { get; set; }
        public int? Min10 { get; set; }
        public int? Min15 { get; set; }
    }

    /// <summary>
    /// Broj sadržaja po kategoriji unutar 5 / 10 / 15 min VOŽNJE — za tablicu
    /// „Dostupnost automobilom (širi kontekst)". Isti dohvat i isti filtri kao
    /// `get-points` (<see cref="LoadPointsInPolygonAsync"/>, ConfigurationPointFilter),
    /// ali nad izokronom auta, i vraća samo brojeve. V. <see cref="CarReachCounter"/>.
    ///
    /// Broje se konfiguracije koje ulaze u zbroj (IncludeInTotals, ne informativne),
    /// jer tablica u izvještaju prikazuje samo njih.
    /// </summary>
    [HttpPost("car-reach-counts")]
    public async Task<ActionResult<List<CarReachCountDto>>> CarReachCounts([FromBody] CoordinateModel location)
    {
        try
        {
            if (location == null) return BadRequest(new { error = "Location parameter is required" });

            var contours = new Dictionary<int, Geometry>();
            var reader = new WKTReader();
            foreach (var minutes in new[] { 5, 10, 15 })
            {
                try
                {
                    var wkt = await _configurationService.GetPolygonWkt(location, "auto", minutes);
                    var g = reader.Read(wkt);
                    g.SRID = 3765;
                    contours[minutes] = g;
                }
                catch (Exception ex)
                {
                    // Bez izokrone nema brojke — NE pada na krug, jer bi to bila
                    // druga mjera pod istim naslovom.
                    Log.Warning(ex, "car-reach-counts: nema izokrone auta {Minutes} min", minutes);
                }
            }
            if (!contours.ContainsKey(15)) return Ok(new List<CarReachCountDto>());

            var allEntities = (await _configurationService.GetAllTypedPoints())
                .Where(e => e.CategoryId.HasValue && e.IncludeInTotals && !e.IsInformationOnly)
                .ToList();
            if (allEntities.Count == 0) return Ok(new List<CarReachCountDto>());

            var categories = new List<Categories>();
            try { categories = await _configurationService.GetAllCategories(); }
            catch (Exception ex) { Log.Error(ex, "car-reach-counts: kategorije nisu učitane"); }
            var categoryById = categories.ToDictionary(c => c.Id);

            var raw = await LoadPointsInPolygonAsync(allEntities, new WKTWriter().Write(contours[15]));

            var claimedFclasses = allEntities
                .Where(e => e.OverridesGenericFclasses?.Count > 0)
                .SelectMany(e => e.OverridesGenericFclasses!)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            var perCategory = new List<(int CategoryId, IEnumerable<Point> Points)>();
            foreach (var entity in allEntities)
            {
                var tablePts = raw.Where(x => x.TableName == entity.TableName).SelectMany(x => x.Points).ToList();
                var typed = ConfigurationPointFilter.Apply(entity, tablePts);
                typed = ConfigurationPointFilter.SuppressClaimed(entity, typed, claimedFclasses);
                perCategory.Add((entity.CategoryId!.Value, typed.Select(p => p.Geometry)));
            }

            var rows = CarReachCounter.Count(perCategory, contours)
                .Select(r => new CarReachCountDto
                {
                    CategoryId = r.CategoryId,
                    Min5 = r.CountsByMinutes.TryGetValue(5, out var a) ? a : null,
                    Min10 = r.CountsByMinutes.TryGetValue(10, out var b) ? b : null,
                    Min15 = r.CountsByMinutes.TryGetValue(15, out var c) ? c : null,
                })
                .ToList();

            // Ista brava kao get-points: kupac ne vidi kategorije ugašenih sekcija.
            rows = await _categoryFilter.FilterAsync(
                rows,
                r => categoryById.TryGetValue(r.CategoryId, out var cat) ? cat.SemanticTags : null,
                User.CustomerTokenId());

            return Ok(rows);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "car-reach-counts failed at ({Lat}, {Lon})", location?.Lat, location?.Lon);
            return StatusCode(500, new { error = "Internal server error" });
        }
    }

    [HttpPost("test-polygon-point")]
    public async Task<List<PointGenericTypedViewModel>> TestPolygonPoint(CoordinateModel location)
    {
        var allEntities = await _configurationService.GetAllTypedPolygonPoints();
        
        // Manually load icon and category data since foreign keys aren't set up
        List<Icons> icons = new List<Icons>();
        List<Categories> categories = new List<Categories>();
        
        try
        {
            icons = await _configurationService.GetAllIcons();
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Failed to load icons for config response");
        }
        
        try
        {
            categories = await _configurationService.GetAllCategories();
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Failed to load categories for config response");
        }

        var consting = "pedestrian";
        var time = 15;

        var polygon = await _configurationService.GetPolygonWkt(location, consting, time);

        var pointsInPolygonResult = new List<PointGenericTypedModel>();

        // Select distinct tables
        var tablesDistinct = allEntities.DistinctBy(x => x.TableName);

        foreach (var entity in tablesDistinct)
        {
            var allColumns = allEntities
                .Where(x => x.TableName == entity.TableName)
                .SelectMany(x => x.ColumnNames)
                .Distinct()
                .ToList();

            var query = _configurationService.BuildPolygonToPointQuery(entity.TableName, allColumns, entity.TypeColumn ?? "");

            var pointsInPolygon = await _configurationService.GetTypedWithinPolygon(polygon, query, entity.TypeColumn ?? "");

            pointsInPolygonResult.Add(new PointGenericTypedModel() { Points = pointsInPolygon, TableName = entity.TableName });
        }

        var tablePoints = new List<PointGenericTypedViewModel>();

        // O(1) lookups — see GetPoints for the same pattern.
        var iconById = icons.ToDictionary(i => i.Id);
        var categoryById = categories.ToDictionary(c => c.Id);

        var claimedFclassesPolygon = allEntities
            .Where(e => e.OverridesGenericFclasses?.Count > 0)
            .SelectMany(e => e.OverridesGenericFclasses!)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        foreach (var entity in allEntities)
        {
            var tableEntities = pointsInPolygonResult.Where(x => x.TableName == entity.TableName);
            List<PointGenericConfigTypedModel> typedPoints;

            // Jedan izvod za sve — v. `ConfigurationPointFilter`.
            typedPoints = ConfigurationPointFilter.Apply(
                entity, tableEntities.SelectMany(x => x.Points));

            if (claimedFclassesPolygon.Count > 0 && (entity.OverridesGenericFclasses == null || entity.OverridesGenericFclasses.Count == 0))
            {
                typedPoints = typedPoints
                    .Where(p => string.IsNullOrEmpty(p.Type) || !claimedFclassesPolygon.Contains(p.Type))
                    .ToList();
            }

            Icons? icon = null;
            if (entity.IconId.HasValue) iconById.TryGetValue(entity.IconId.Value, out icon);
            Categories? category = null;
            if (entity.CategoryId.HasValue) categoryById.TryGetValue(entity.CategoryId.Value, out category);

            tablePoints.Add(
                new PointGenericTypedViewModel
                {
                    TableName = entity.TableName,
                    ColumnNames = entity.ColumnDisplayNames,
                    PointGenericModel = typedPoints,
                    Image = icon?.Image ?? "",
                    CategoryId = entity.CategoryId,
                    CategoryName = CategoryDisplay.GetDisplayName(category, entity.TableName),
                    SemanticTags = category?.SemanticTags,
                    UserFriendlyName = entity.UserFriendlyName,
                    IconId = entity.IconId
                });
        }

        // Ista brava na retcima kao GetPoints.
        return await _categoryFilter.FilterAsync(
            tablePoints,
            vm => vm.CategoryId.HasValue && categoryById.TryGetValue(vm.CategoryId.Value, out var c)
                ? c.SemanticTags
                : null,
            User.CustomerTokenId());
    }

    /// <summary>
    /// Get the polygon WKT used for filtering POIs (15-minute pedestrian isochrone)
    /// This is the same polygon used for get-points and get-polygons endpoints
    /// </summary>
    [HttpPost("get-polygon-wkt")]
    public async Task<ActionResult<string>> GetPolygonWkt([FromBody] CoordinateModel location)
    {
        try
        {
            if (location == null)
            {
                return BadRequest(new { error = "Location parameter is required" });
            }

            var consting = "pedestrian";
            var time = 15;

            var (polygon, _) = await ResolveSearchPolygonAsync(location, consting, time);

            return Ok(polygon);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "GetPolygonWkt failed at ({Lat}, {Lon})", location?.Lat, location?.Lon);
            return StatusCode(500, new { error = "Internal server error" });
        }
    }

    [HttpPost("get-polygons")]
    public async Task<ActionResult<List<PolygonGenericTypedViewModel>>> GetPolygons([FromBody] CoordinateModel location)
    {
        try
        {
            if (location == null)
            {
                return BadRequest(new { error = "Location parameter is required" });
            }

            var allEntities = (await _configurationService.GetAllTypedAreas())
                .ToList();
            
            // Manually load icon and category data since foreign keys aren't set up
            List<Icons> icons = new List<Icons>();
            List<Categories> categories = new List<Categories>();
            
            try
            {
                icons = await _configurationService.GetAllIcons();
            }
            catch (Exception ex)
            {
                Log.Error(ex, "Failed to load icons for config response");
            }
            
            try
            {
                categories = await _configurationService.GetAllCategories();
            }
            catch (Exception ex)
            {
                Log.Error(ex, "Failed to load categories for config response");
            }

            var iconLookup = icons.ToDictionary(i => i.Id, i => i);
            var categoryLookup = categories.ToDictionary(c => c.Id, c => c);
            
            var consting = "pedestrian";
            var time = 15;

            var (polygon, _) = await ResolveSearchPolygonAsync(location, consting, time);

            // Points for "only when contains location" filter.
            // Keep both WGS84 and HTRS96 because polygon geometries can arrive in either SRID.
            var searchLocationPointWgs84 = new Point(new Coordinate(location.Lon, location.Lat)) { SRID = 4326 };
            var searchLocationPointHtrs96 = TransformService.TransformWgs84ToHTRS96(searchLocationPointWgs84);

            // If the client supplied a building footprint, prefer polygon-on-polygon
            // overlap against the actual building geometry. Falls back to the
            // building centroid (and ultimately the clicked point) on failure.
            var (buildingFootprintHtrs96, buildingCentroidHtrs96) =
                TryParseBuildingFootprint(location.BuildingGeometry);

            // Per-entity analysis info:
            // - SearchWkt is always the default isochrone polygon for data retrieval/display.
            // - AnalysisRadiusMeters (if set) is used only for coverage percent calculation.
            var entitySearchInfo = new List<(ConfigurationModel Entity, string SearchWkt, Polygon? CirclePolygon)>();
            foreach (var entity in allEntities)
            {
                string searchWkt = polygon;
                Polygon? circlePolygon = null;
                if (entity.AnalysisRadiusMeters.HasValue && entity.AnalysisRadiusMeters.Value > 0)
                {
                    circlePolygon = TransformService.CreateCircleHtrs96(location.Lon, location.Lat, entity.AnalysisRadiusMeters.Value);
                }
                entitySearchInfo.Add((entity, searchWkt, circlePolygon));
            }

            // One query per (table, searchWkt, **this entity's ColumnNames**). Merging DISTINCT columns
            // across configs on the same table broke ColumnValues order vs ColumnDisplayNames (e.g. "Polygon" labels).
            var polygonCache = new Dictionary<string, List<PolygonGenericConfigTypedModel>>();
            var valueLabeler = await LoadColumnValueLabelerAsync();
            var uniqueQuerySpecs = entitySearchInfo
                .Select(x => (
                    Key: PolygonQueryCacheKey(x.Entity.TableName, x.SearchWkt, x.Entity.ColumnNames),
                    Entity: x.Entity,
                    SearchWkt: x.SearchWkt))
                .GroupBy(x => x.Key)
                .Select(g => g.First())
                .ToList();

            foreach (var spec in uniqueQuerySpecs)
            {
                try
                {
                    var e = spec.Entity;
                    var query = _configurationService.BuildPolygonQuery(e.TableName, e.ColumnNames, e.TypeColumn ?? "");
                    var polygonsInPolygon =
                        await _configurationService.GetTypedPolygonsWithinPolygon(spec.SearchWkt, query, e.TypeColumn ?? "");
                    // Šifra → naziv iz šifrarnika. Ovdje, na razini upita: ColumnNames
                    // ovog spec-a su upravo stupci kojima su vrijednosti poravnate.
                    valueLabeler.Apply(e.TableName, e.ColumnNames, polygonsInPolygon);
                    polygonCache[spec.Key] = polygonsInPolygon;
                }
                catch (Exception ex)
                {
                    Log.Error(ex, "GetPolygons: failed to query table {Table}; this layer will be missing from the response",
                        spec.Entity.TableName);
                }
            }

            var tablePolygons = new List<PolygonGenericTypedViewModel>();

            var claimedFclassesPolygons = allEntities
                .Where(e => e.OverridesGenericFclasses?.Count > 0)
                .SelectMany(e => e.OverridesGenericFclasses!)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            foreach (var (entity, searchWkt, circlePolygon) in entitySearchInfo)
            {
                var cacheKey = PolygonQueryCacheKey(entity.TableName, searchWkt, entity.ColumnNames);
                if (!polygonCache.TryGetValue(cacheKey, out var allPolygonsForTable))
                    allPolygonsForTable = new List<PolygonGenericConfigTypedModel>();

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

                // Suppress polygons whose type values are claimed by an authoritative configuration.
                if (claimedFclassesPolygons.Count > 0 && (entity.OverridesGenericFclasses == null || entity.OverridesGenericFclasses.Count == 0))
                {
                    typedPolygons = typedPolygons
                        .Where(p => string.IsNullOrEmpty(p.Type) || !claimedFclassesPolygons.Contains(p.Type))
                        .ToList();
                }

                var categoryForEntity = entity.CategoryId.HasValue && categoryLookup.TryGetValue(entity.CategoryId.Value, out var categoryEntity)
                    ? categoryEntity
                    : null;
                // Configuration flag has priority. Category flag is fallback only when configuration value is not set.
                bool effectiveOnlyCountWhenContains = entity.OnlyCountWhenContainsLocation.HasValue
                    ? entity.OnlyCountWhenContainsLocation.Value
                    : (categoryForEntity?.OnlyCountWhenContainsLocation == true);

                bool containsSearchedLocation = typedPolygons.Any(p =>
                    p.Geometry != null &&
                    PolygonContainsLocation(
                        p.Geometry,
                        buildingFootprintHtrs96,
                        buildingCentroidHtrs96,
                        searchLocationPointWgs84,
                        searchLocationPointHtrs96));

                if (effectiveOnlyCountWhenContains)
                {
                    typedPolygons = typedPolygons
                        .Where(p =>
                            p.Geometry != null &&
                            PolygonContainsLocation(
                                p.Geometry,
                                buildingFootprintHtrs96,
                                buildingCentroidHtrs96,
                                searchLocationPointWgs84,
                                searchLocationPointHtrs96))
                        .ToList();
                }

                /* Udio tlocrta zgrade u svakom poligonu. Računa se tek kad je
                   tlocrt poslan; bez njega ostaje `null` i preglednik se vraća
                   na ponašanje bez omjera (jedna zona umjesto podjele). */
                if (buildingFootprintHtrs96 != null)
                {
                    foreach (var p in typedPolygons)
                    {
                        if (p.Geometry == null) continue;
                        p.OverlapRatio = PolygonOverlapRatio(p.Geometry, buildingFootprintHtrs96);
                    }
                }

                double? coveragePercent = null;
                if (circlePolygon != null && circlePolygon.Area > 0 && typedPolygons.Count > 0)
                {
                    try
                    {
                        // Izreži pa spoji jednom — v. PolygonCoverageCalculator (iterativna
                        // unija cijelih šuma bila je glavni potrošač CPU-a ovog endpointa).
                        coveragePercent = PolygonCoverageCalculator.Percent(
                            circlePolygon, typedPolygons.Select(p => p.Geometry));
                    }
                    catch (Exception ex)
                    {
                        Log.Warning(ex, "GetPolygons: pokrivenost za {Table} nije izračunata", entity.TableName);
                        coveragePercent = null;
                    }
                }

                // Keep entry even when there are no polygons so locationNote can still be surfaced in Details.

                var icon = entity.IconId.HasValue && iconLookup.TryGetValue(entity.IconId.Value, out var iconEntity)
                    ? iconEntity
                    : null;
                var category = categoryForEntity;
                string? locationNote = containsSearchedLocation
                    ? (entity.NoteWhenContainsLocation ?? category?.NoteWhenContainsLocation)
                    : (entity.NoteWhenNotContainsLocation ?? category?.NoteWhenNotContainsLocation);

                tablePolygons.Add(
                    new PolygonGenericTypedViewModel
                    {
                        TableName = entity.TableName,
                        ColumnNames = entity.ColumnDisplayNames,
                        ColumnDisplayNames = entity.ColumnDisplayNames,
                        PolygonGenericModel = typedPolygons,
                        Image = icon?.Image ?? "",
                        CategoryId = entity.CategoryId,
                        CategoryName = CategoryDisplay.GetDisplayName(category, entity.TableName),
                        SemanticTags = category?.SemanticTags,
                        UserFriendlyName = entity.UserFriendlyName,
                        IconId = entity.IconId,
                        Color = entity.Color,
                        CoveragePercent = coveragePercent,
                        AnalysisRadiusMeters = entity.AnalysisRadiusMeters,
                        OnlyCountWhenContainsLocation = effectiveOnlyCountWhenContains,
                        ShowToClient = entity.ShowToClient,
                        IncludeInTotals = entity.IncludeInTotals,
                        IsInformationOnly = entity.IsInformationOnly,
                        ContainsSearchedLocation = containsSearchedLocation,
                        AllowMultipleContaining = entity.AllowMultipleContaining,
                        LocationNote = locationNote
                    });
            }

            // Brava na retcima — kao u GetPoints, preko CategoryId → SemanticTags.
            tablePolygons = await _categoryFilter.FilterAsync(
                tablePolygons,
                vm => vm.CategoryId.HasValue && categoryLookup.TryGetValue(vm.CategoryId.Value, out var c)
                    ? c.SemanticTags
                    : null,
                User.CustomerTokenId());

            return Ok(tablePolygons);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "GetPolygons failed at ({Lat}, {Lon})", location?.Lat, location?.Lon);
            return StatusCode(500, new { error = "Internal server error" });
        }
    }

    /// <summary>
    /// Cache key must include the configured column list so <see cref="PolygonGenericConfigTypedModel.ColumnValues"/>
    /// stays aligned with <see cref="PolygonGenericTypedViewModel.ColumnNames"/> for each configuration row.
    /// </summary>
    private static string PolygonQueryCacheKey(string tableName, string searchWkt, List<string>? columnNames)
    {
        var cols = columnNames is { Count: > 0 }
            ? string.Join('\u001e', columnNames)
            : "";
        return $"{tableName}\0{searchWkt}\0{cols}";
    }

    /// <summary>
    /// Returns the closest emergency / medical / safety service POI for each
    /// configured table (police stations, hospitals, pharmacies, fire stations).
    /// Distance is computed via PostGIS ST_Distance in HTRS96 (metres).
    /// Walking-time estimate: distance / 80 m/min (≈ 5 km/h).
    /// </summary>
    [HttpPost("closest-services")]
    public async Task<ActionResult<List<ClosestServiceResult>>> GetClosestServices([FromBody] ClosestServicesRequest request)
    {
        try
        {
            if (request == null)
                return BadRequest(new { error = "Request is required" });

            // Safe to inline — lon/lat are doubles, no SQL injection risk.
            var lon = request.Longitude.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var lat = request.Latitude.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var radius = Math.Max(100, Math.Min(20000, request.RadiusMeters));

            var serviceDefinitions = new[]
            {
                ("Police_stations",   "Policijska postaja",     "🚔"),
                ("Medical_buildings", "Bolnica / Dom zdravlja",  "🏥"),
                ("Medical_center",    "Hitna / Ambulanta",      "🩺"),
                ("Pharmacies",        "Ljekarna",                "💊"),
                ("Fire_stations",     "Vatrogasna postaja",      "🚒"),
            };

            var results = new List<ClosestServiceResult>();

            foreach (var (tableName, label, emoji) in serviceDefinitions)
            {
                try
                {
                    var query = $@"
                        SELECT
                            name,
                            ST_X(ST_Transform(geom, 4326)) AS lon,
                            ST_Y(ST_Transform(geom, 4326)) AS lat,
                            ROUND(ST_Distance(
                                geom,
                                ST_Transform(ST_SetSRID(ST_MakePoint({lon}, {lat}), 4326), 3765)
                            )::numeric, 0) AS distance_meters
                        FROM public.""{tableName}""
                        WHERE ST_DWithin(
                            geom,
                            ST_Transform(ST_SetSRID(ST_MakePoint({lon}, {lat}), 4326), 3765),
                            {radius}
                        )
                        ORDER BY distance_meters
                        LIMIT 1";

                    var rows = await _configurationService.GetRawData(query);
                    if (rows.Count == 0) continue;
                    if (rows[0] is not Dictionary<string, object?> row) continue;

                    double distM = row.TryGetValue("distance_meters", out var d) && d != null
                        ? Convert.ToDouble(d) : 0;
                    double walkMin = Math.Round(distM / 80.0, 0);
                    string? name = row.TryGetValue("name", out var n) ? n?.ToString() : null;
                    double rLon = row.TryGetValue("lon", out var lo) && lo != null ? Convert.ToDouble(lo) : request.Longitude;
                    double rLat = row.TryGetValue("lat", out var la) && la != null ? Convert.ToDouble(la) : request.Latitude;

                    results.Add(new ClosestServiceResult
                    {
                        ServiceType    = tableName,
                        Label          = $"{emoji} {label}",
                        Name           = name,
                        DistanceMeters = distM,
                        WalkingMinutes = walkMin,
                        Latitude       = rLat,
                        Longitude      = rLon,
                    });
                }
                catch (Exception tableEx)
                {
                    // Table may not exist in this deployment — skip silently.
                    Log.Debug("closest-services: skipped table {Table}: {Msg}", tableName, tableEx.Message);
                }
            }

            // Hitne službe nemaju SemanticTags pa sve padaju u objects_in_reach
            // — jedinstvena brava na retku kao i za ostale kategorije.
            var filteredResults = await _categoryFilter.FilterAsync(
                results,
                _ => null,
                User.CustomerTokenId());

            return Ok(filteredResults);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "GetClosestServices failed for ({Lat},{Lon})", request?.Latitude, request?.Longitude);
            return StatusCode(500, new { error = "Internal server error" });
        }
    }
}

/// <summary>Request model for <c>POST /api/config/closest-services</c>.</summary>
public class ClosestServicesRequest
{
    public double Latitude     { get; set; }
    public double Longitude    { get; set; }
    /// <summary>Search radius in metres (clamped 100–20 000). Default 5 000 m.</summary>
    public int    RadiusMeters { get; set; } = 5000;
}

/// <summary>Response row from <c>POST /api/config/closest-services</c>.</summary>
public class ClosestServiceResult
{
    public string  ServiceType    { get; set; } = string.Empty;
    public string  Label          { get; set; } = string.Empty;
    public string? Name           { get; set; }
    public double  DistanceMeters { get; set; }
    public double  WalkingMinutes { get; set; }
    public double  Latitude       { get; set; }
    public double  Longitude      { get; set; }
}
