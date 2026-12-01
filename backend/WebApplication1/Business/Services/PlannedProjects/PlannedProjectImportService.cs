using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Core.Infrastructure.Data.Models;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using NetTopologySuite.Geometries;

namespace Business.Services.PlannedProjects;

/// <summary>
/// Imports planned-project candidates from configured sources (ArcGIS today).
///
/// THE RULE THIS FILE EXISTS TO ENFORCE (TASK §2 / §7):
///   UNIQUE (SourceId, ExternalId) ⇒ the same record is never duplicated.
///   On a re-run, for each record:
///     - always set LastSeenAt;
///     - same ContentHash  ⇒ change nothing else (operator never sees it twice);
///     - changed ContentHash ⇒ refresh the data fields, and if the row had
///       already been reviewed set ReviewStatus = 'promijenjeno' (the decision
///       is preserved but flagged for re-review). 'novo' stays 'novo'.
///   Review-only fields (ReviewedBy/At/Note/IsNegativeOverride) are NEVER
///   touched by the importer.
/// </summary>
public class PlannedProjectImportService : IPlannedProjectImportService
{
    private readonly DreamDwellContext _db;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ILogger<PlannedProjectImportService> _logger;

    private const int PageSize = 1000;
    private const int PaginationSafetyCap = 200_000;
    private const string FallbackCategory = "planned-other";
    private const string UnknownStatus = "unknown";

    public PlannedProjectImportService(
        DreamDwellContext db,
        IHttpClientFactory httpClientFactory,
        ILogger<PlannedProjectImportService> logger)
    {
        _db = db;
        _httpClientFactory = httpClientFactory;
        _logger = logger;
    }

    public async Task<ImportRunResult> RunAsync(long sourceId, CancellationToken ct = default)
    {
        var source = await _db.PlannedProjectSources.FindAsync(new object?[] { sourceId }, ct);
        if (source == null) return ImportRunResult.Error("Izvor nije pronađen.");
        return await RunSourceAsync(source, ct);
    }

    public async Task<Dictionary<long, ImportRunResult>> RunAllAsync(CancellationToken ct = default)
    {
        var sources = await _db.PlannedProjectSources
            .Where(s => s.IsEnabled)
            .OrderBy(s => s.Id)
            .ToListAsync(ct);

        var results = new Dictionary<long, ImportRunResult>();
        foreach (var source in sources)
        {
            // One bad source must not abort the batch — run-all reports per source.
            try
            {
                results[source.Id] = await RunSourceAsync(source, ct);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "PlannedProject import threw for source {Id}", source.Id);
                results[source.Id] = await SafeMarkErrorAsync(source, ex.Message, ct);
            }
        }
        return results;
    }

    private async Task<ImportRunResult> RunSourceAsync(PlannedProjectSource source, CancellationToken ct)
    {
        if (!string.Equals(source.SourceType, "arcgis", StringComparison.OrdinalIgnoreCase))
        {
            var msg = $"SourceType '{source.SourceType}' nije podržan za automatski uvoz.";
            await MarkRunAsync(source, "error", msg, 0, 0, 0, ct);
            return ImportRunResult.Error(msg);
        }

        try
        {
            var r = await ImportArcgisAsync(source, ct);
            await MarkRunAsync(source, r.Status, r.Message, r.Found, r.New, r.Changed, ct);
            return r;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "PlannedProject import error for source {Id} ({Name})", source.Id, source.Name);
            await MarkRunAsync(source, "error", ex.Message, 0, 0, 0, ct);
            return ImportRunResult.Error(ex.Message);
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // ArcGIS fetch + map + upsert
    // ─────────────────────────────────────────────────────────────────────────

    private async Task<ImportRunResult> ImportArcgisAsync(PlannedProjectSource source, CancellationToken ct)
    {
        var fieldMap = ReadMapping(source.FieldMapping);
        var categoryMap = ReadMapping(source.CategoryMapping);
        var statusMap = ReadMapping(source.StatusMapping);
        var queryParams = ReadQueryParams(source.QueryParams);

        if (!fieldMap.TryGetValue("ExternalId", out var extIdField) || string.IsNullOrWhiteSpace(extIdField))
            throw new InvalidOperationException("FieldMapping mora sadržavati 'ExternalId' — bez njega se ne može deduplicirati.");
        if (!fieldMap.TryGetValue("Title", out var titleField) || string.IsNullOrWhiteSpace(titleField))
            throw new InvalidOperationException("FieldMapping mora sadržavati 'Title'.");

        var client = _httpClientFactory.CreateClient();
        client.Timeout = TimeSpan.FromMinutes(2);

        int found = 0, fresh = 0, changed = 0, skipped = 0;
        int offset = 0;
        bool more;

        do
        {
            var url = BuildUrl(source.Url, queryParams, offset, PageSize, extIdField);
            _logger.LogInformation("PlannedProject import {Name} offset={Offset}: {Url}", source.Name, offset, url);

            using var resp = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct);
            resp.EnsureSuccessStatusCode();
            await using var stream = await resp.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);

            var root = doc.RootElement;
            if (!root.TryGetProperty("features", out var featuresEl) || featuresEl.ValueKind != JsonValueKind.Array)
                break;

            // Map the whole page first, then upsert in one lookup pass (avoids a
            // DB round-trip per feature).
            var mappedPage = new List<MappedCandidate>();
            foreach (var feature in featuresEl.EnumerateArray())
            {
                found++;
                var rawFeatureJson = feature.GetRawText();
                var node = JsonNode.Parse(rawFeatureJson);
                var attrs = (node?["attributes"] as JsonObject) ?? new JsonObject();
                var geom = node?["geometry"] as JsonObject;

                var externalId = AsString(attrs[extIdField]);
                if (string.IsNullOrWhiteSpace(externalId))
                {
                    _logger.LogWarning("PlannedProject {Name}: značka bez '{Field}', preskačem.", source.Name, extIdField);
                    continue;
                }

                mappedPage.Add(MapFeature(attrs, geom, fieldMap, categoryMap, statusMap, externalId, titleField, rawFeatureJson));
            }

            var (n, ch, sk) = await UpsertPageAsync(source.Id, mappedPage, ct);
            await _db.SaveChangesAsync(ct);
            fresh += n; changed += ch; skipped += sk;

            more = root.TryGetProperty("exceededTransferLimit", out var etl) && etl.ValueKind == JsonValueKind.True;
            offset += PageSize;
            if (offset > PaginationSafetyCap)
            {
                _logger.LogWarning("PlannedProject {Name}: dostignut sigurnosni limit paginacije ({Cap}).", source.Name, PaginationSafetyCap);
                break;
            }
        } while (more);

        return ImportRunResult.Ok(found, fresh, changed, skipped);
    }

    private async Task<(int New, int Changed, int Skipped)> UpsertPageAsync(
        long sourceId, List<MappedCandidate> page, CancellationToken ct)
    {
        // Dedupe unutar stranice. Dva zapisa s istim ExternalId-em (preklapanje
        // stranica, ili izvor s duplikatom) inače završe kao dva Add-a i cijela
        // stranica padne na jedinstvenom indeksu. Zadnji viđeni pobjeđuje.
        page = page.GroupBy(p => p.ExternalId).Select(g => g.Last()).ToList();

        var externalIds = page.Select(p => p.ExternalId).ToList();
        var existing = await _db.PlannedProjectCandidates
            .Where(c => c.SourceId == sourceId && externalIds.Contains(c.ExternalId))
            .ToDictionaryAsync(c => c.ExternalId, ct);

        int fresh = 0, changed = 0, skipped = 0;
        foreach (var m in page)
        {
            if (existing.TryGetValue(m.ExternalId, out var row))
            {
                row.LastSeenAt = DateTime.UtcNow;
                if (row.ContentHash == m.ContentHash)
                {
                    skipped++;
                    continue;
                }

                // Content changed: refresh the data fields only. Review fields
                // are sacred — an operator decision is never silently overwritten.
                row.Title = m.Title;
                row.Description = m.Description;
                row.CategoryKey = m.CategoryKey;
                row.RawCategory = m.RawCategory;
                row.Status = m.Status;
                row.RawStatus = m.RawStatus;
                row.LocationText = m.LocationText;
                row.Lat = m.Lat;
                row.Lon = m.Lon;
                row.Geom4326 = m.Geom4326;
                row.LocationPrecision = m.LocationPrecision;
                row.PlannedYear = m.PlannedYear;
                row.EstimatedValueEur = m.EstimatedValueEur;
                row.SourceDate = m.SourceDate;
                row.RawJson = m.RawJson;
                row.ContentHash = m.ContentHash;

                // Već pregledan redak ide natrag u red SAMO ako je promjena
                // sadržajna. Izvor zna prepraviti interpunkciju ili velika
                // slova u nazivu; vraćati odbijenu stavku na stol zbog toga je
                // šum koji operatera nauči da ignorira „promijenjeno".
                if (row.ReviewStatus != PlannedProjectReviewStatus.Novo && IsMaterialChange(row, m))
                    row.ReviewStatus = PlannedProjectReviewStatus.Promijenjeno;

                changed++;
            }
            else
            {
                _db.PlannedProjectCandidates.Add(new PlannedProjectCandidate
                {
                    SourceId = sourceId,
                    ExternalId = m.ExternalId,
                    ContentHash = m.ContentHash,
                    Title = m.Title,
                    Description = m.Description,
                    CategoryKey = m.CategoryKey,
                    RawCategory = m.RawCategory,
                    Status = m.Status,
                    RawStatus = m.RawStatus,
                    LocationText = m.LocationText,
                    Lat = m.Lat,
                    Lon = m.Lon,
                    Geom4326 = m.Geom4326,
                    LocationPrecision = m.LocationPrecision,
                    PlannedYear = m.PlannedYear,
                    EstimatedValueEur = m.EstimatedValueEur,
                    SourceDate = m.SourceDate,
                    RawJson = m.RawJson,
                    ReviewStatus = PlannedProjectReviewStatus.Novo,
                    FirstSeenAt = DateTime.UtcNow,
                    LastSeenAt = DateTime.UtcNow,
                });
                fresh++;
            }
        }
        return (fresh, changed, skipped);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Mapping
    // ─────────────────────────────────────────────────────────────────────────

    private MappedCandidate MapFeature(
        JsonObject attrs, JsonObject? geom,
        Dictionary<string, string> fieldMap,
        Dictionary<string, string> categoryMap,
        Dictionary<string, string> statusMap,
        string externalId, string titleField,
        string rawFeatureJson)
    {
        string? Attr(string ourName)
        {
            if (!fieldMap.TryGetValue(ourName, out var f) || string.IsNullOrEmpty(f)) return null;
            return AsString(attrs[f]);
        }

        var title = !string.IsNullOrWhiteSpace(AsString(attrs[titleField])) ? AsString(attrs[titleField])! : "(bez naziva)";
        var description = Attr("Description");
        var locationText = Attr("LocationText");
        var rawCategory = Attr("RawCategory");
        var rawStatus = Attr("RawStatus");
        var categoryKey = ResolveMappedValue(categoryMap, rawCategory, FallbackCategory);
        var status = ResolveMappedValue(statusMap, rawStatus, UnknownStatus);
        var plannedYear = ParseInt(Attr("PlannedYear"));
        var estimated = ParseDecimal(Attr("EstimatedValueEur"));

        // Geometry. Point → Lat/Lon only (the DB trigger builds geom_4326).
        // Line/polygon → geom set directly + a representative Lat/Lon.
        // No geometry, or coordinates that are clearly not WGS84 (the source
        // ignored outSR) → 'unknown' and NULL coordinate. Never a centre.
        double? lat = null, lon = null;
        Geometry? g = null;
        var precision = "unknown";
        if (geom != null)
        {
            var (la, lo, lineGeom) = ParseGeometry(geom);
            if (la.HasValue && lo.HasValue)
            {
                lat = la; lon = lo; precision = "exact";
            }
            else if (lineGeom != null && lineGeom.Coordinates.Length > 0)
            {
                g = lineGeom;
                var rep = lineGeom.Coordinates[0];
                lat = rep.Y; lon = rep.X; precision = "exact";
            }
        }

        // RawJson je IZVORNI zapis, nepromijenjen.
        //
        // Prethodna izvedba je slagala novi JsonObject iz `attrs` i `geom`, ali
        // oba su već djeca parsiranog featurea. System.Text.Json ne dopušta
        // čvoru dva roditelja i baca "The node already has a parent" — što je
        // rušilo SVAKI zapis SVAKOG izvora, a vidjelo se samo kao LastRunStatus
        // = error.
        //
        // Uz to, izvorni tekst je i sadržajno ispravniji: nosi i polja koja
        // nismo mapirali, pa operater u Manageru vidi cijelu izvornu tvrdnju
        // pored naše interpretacije — što je i bila svrha ovog stupca.
        var rawJson = JsonDocument.Parse(rawFeatureJson);

        var hash = ComputeHash(title, description, categoryKey, rawCategory, status, rawStatus,
            locationText, lat, lon, plannedYear, estimated);

        return new MappedCandidate
        {
            ExternalId = externalId,
            Title = title,
            Description = description,
            CategoryKey = categoryKey,
            RawCategory = rawCategory,
            Status = status,
            RawStatus = rawStatus,
            LocationText = locationText,
            Lat = lat,
            Lon = lon,
            Geom4326 = g,
            LocationPrecision = precision,
            PlannedYear = plannedYear,
            EstimatedValueEur = estimated,
            SourceDate = null,
            RawJson = rawJson,
            ContentHash = hash,
        };
    }

    private static string ResolveMappedValue(Dictionary<string, string> map, string? raw, string fallback)
    {
        if (string.IsNullOrWhiteSpace(raw)) return map.TryGetValue("*", out var star) ? star : fallback;
        if (map.TryGetValue(raw, out var direct) && !string.IsNullOrWhiteSpace(direct)) return direct;
        if (map.TryGetValue("*", out var fb)) return fb;
        return fallback;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Geometry from ArcGIS JSON (point / polyline / polygon)
    // ─────────────────────────────────────────────────────────────────────────

    private static readonly GeometryFactory _geomFactory = new GeometryFactory(new PrecisionModel(), 4326);

    private static (double? lat, double? lon, Geometry? geom) ParseGeometry(JsonObject geom)
    {
        // Point: { "x": lon, "y": lat }
        if (geom.TryGetPropertyValue("x", out var xv) && geom.TryGetPropertyValue("y", out var yv))
        {
            var x = AsDouble(xv); var y = AsDouble(yv);
            if (x.HasValue && y.HasValue && IsValidWgs84(y.Value, x.Value))
                return (y, x, null);
            return (null, null, null);
        }
        // Polyline: { "paths": [ [[x,y],...], ... ] }
        if (geom.TryGetPropertyValue("paths", out var pv) && pv is JsonArray paths && paths.Count > 0)
            return (null, null, BuildLine(paths));
        // Polygon: { "rings": [ [[x,y],...], ... ] }
        if (geom.TryGetPropertyValue("rings", out var rv) && rv is JsonArray rings && rings.Count > 0)
            return (null, null, BuildPolygon(rings));
        return (null, null, null);
    }

    private static Geometry BuildLine(JsonArray paths)
    {
        var lines = new List<LineString>();
        foreach (var path in paths.OfType<JsonArray>())
        {
            var coords = ToCoordinates(path);
            if (coords.Length >= 2) lines.Add(_geomFactory.CreateLineString(coords));
        }
        if (lines.Count == 0) return _geomFactory.CreateLineString(Array.Empty<Coordinate>());
        return lines.Count == 1 ? lines[0] : _geomFactory.CreateMultiLineString(lines.ToArray());
    }

    private static Geometry BuildPolygon(JsonArray rings)
    {
        var polys = new List<Polygon>();
        foreach (var ring in rings.OfType<JsonArray>())
        {
            var coords = EnsureClosed(ToCoordinates(ring));
            if (coords.Length < 4) continue;
            polys.Add(_geomFactory.CreatePolygon(coords));
        }
        if (polys.Count == 0) return _geomFactory.CreatePolygon(Array.Empty<Coordinate>());
        return polys.Count == 1 ? polys[0] : _geomFactory.CreateMultiPolygon(polys.ToArray());
    }

    private static Coordinate[] ToCoordinates(JsonArray ring)
        => ring.OfType<JsonArray>()
               .Select(p => new Coordinate(AsDouble(p[0]) ?? 0, AsDouble(p[1]) ?? 0))
               .ToArray();

    private static Coordinate[] EnsureClosed(Coordinate[] coords)
    {
        if (coords.Length < 2) return coords;
        var first = coords[0]; var last = coords[^1];
        if (first.X == last.X && first.Y == last.Y) return coords;
        var closed = new Coordinate[coords.Length + 1];
        Array.Copy(coords, closed, coords.Length);
        closed[^1] = new Coordinate(first.X, first.Y);
        return closed;
    }

    /// <summary>
    /// Je li promjena vrijedna ponovnog pregleda.
    ///
    /// Sadržajno je: lokacija, kategorija, status, godina i iznos — sve na
    /// temelju čega je operater donio odluku. Nije: dotjeran naziv ili opis.
    /// Usporedba naziva zanemaruje razliku u razmacima i veličini slova.
    /// </summary>
    private static bool IsMaterialChange(PlannedProjectCandidate row, MappedCandidate m)
    {
        static string Norm(string? v) =>
            string.Join(' ', (v ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).ToLowerInvariant();
        static bool CoordMoved(double? a, double? b) =>
            (a.HasValue != b.HasValue) || (a.HasValue && Math.Abs(a.Value - b!.Value) > 0.00001);

        return CoordMoved(row.Lat, m.Lat)
            || CoordMoved(row.Lon, m.Lon)
            || row.LocationPrecision != m.LocationPrecision
            || Norm(row.LocationText) != Norm(m.LocationText)
            || row.CategoryKey != m.CategoryKey
            || row.Status != m.Status
            || row.PlannedYear != m.PlannedYear
            || row.EstimatedValueEur != m.EstimatedValueEur;
    }

    private static bool IsValidWgs84(double lat, double lon)
        => lat is >= -90 and <= 90 && lon is >= -180 and <= 180;

    // ─────────────────────────────────────────────────────────────────────────
    // JSON / scalar helpers
    // ─────────────────────────────────────────────────────────────────────────

    private static Dictionary<string, string> ReadMapping(Dictionary<string, string?>? src)
        => (src ?? new()).Where(kv => kv.Value != null).ToDictionary(kv => kv.Key, kv => kv.Value!);

    private static Dictionary<string, string> ReadQueryParams(JsonDocument? doc)
    {
        var result = new Dictionary<string, string>();
        if (doc == null || doc.RootElement.ValueKind != JsonValueKind.Object) return result;
        foreach (var prop in doc.RootElement.EnumerateObject())
            result[prop.Name] = prop.Value.ValueKind switch
            {
                JsonValueKind.String => prop.Value.GetString() ?? "",
                JsonValueKind.Null => "",
                _ => prop.Value.GetRawText(),
            };
        return result;
    }

    private static string? AsString(JsonNode? node)
    {
        if (node == null) return null;
        return node is JsonValue v && v.TryGetValue<string>(out var s) ? s : node.ToString();
    }

    private static double? AsDouble(JsonNode? node)
        => double.TryParse(AsString(node), NumberStyles.Any, CultureInfo.InvariantCulture, out var d) ? d : null;

    private static int? ParseInt(string? s)
        => int.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out var i) ? i : null;

    private static decimal? ParseDecimal(string? s)
        => decimal.TryParse(s, NumberStyles.Any, CultureInfo.InvariantCulture, out var d) ? d : null;

    private static string BuildUrl(string baseUrl, Dictionary<string, string> queryParams, int offset, int pageSize,
        string? orderByField = null)
    {
        var pairs = new List<KeyValuePair<string, string>>(queryParams)
        {
            new("resultOffset", offset.ToString(CultureInfo.InvariantCulture)),
            new("resultRecordCount", pageSize.ToString(CultureInfo.InvariantCulture)),
        };

        // Paginacija preko resultOffset bez sortiranja NIJE stabilna — ArcGIS ne
        // jamči isti redoslijed između dva upita, pa se zapisi mogu ponoviti na
        // jednoj stranici i potpuno preskočiti na drugoj. Preskočeni zapis je
        // gori od ponovljenog: nikad se ne pojavi u redu za pregled, a ništa ne
        // javlja grešku.
        //
        // Sortiramo po polju identiteta (`ExternalId` iz FieldMapping), koje je
        // po definiciji stabilno. Operater to smije nadjačati preko QueryParams.
        if (!string.IsNullOrWhiteSpace(orderByField) &&
            !queryParams.ContainsKey("orderByFields"))
        {
            pairs.Add(new("orderByFields", orderByField!));
        }
        var qs = string.Join("&", pairs.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value ?? string.Empty)}"));
        var sep = baseUrl.Contains('?') ? "&" : "?";
        return baseUrl + sep + qs;
    }

    private static string ComputeHash(params object?[] parts)
    {
        var sb = new StringBuilder();
        foreach (var p in parts)
        {
            sb.Append('\u0001').Append(p switch
            {
                null => string.Empty,
                double d => d.ToString(CultureInfo.InvariantCulture),
                decimal dec => dec.ToString(CultureInfo.InvariantCulture),
                int i => i.ToString(CultureInfo.InvariantCulture),
                _ => p.ToString() ?? string.Empty,
            });
        }
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString()));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Run bookkeeping
    // ─────────────────────────────────────────────────────────────────────────

    private async Task MarkRunAsync(PlannedProjectSource s, string status, string? msg, int found, int n, int changed, CancellationToken ct)
    {
        s.LastRunAt = DateTime.UtcNow;
        s.LastRunStatus = status;
        s.LastRunMessage = msg;
        s.LastRunFound = found;
        s.LastRunNew = n;
        s.LastRunChanged = changed;
        s.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
    }

    private async Task<ImportRunResult> SafeMarkErrorAsync(PlannedProjectSource s, string message, CancellationToken ct)
    {
        try { await MarkRunAsync(s, "error", message, 0, 0, 0, ct); }
        catch (Exception ex) { _logger.LogError(ex, "Failed to record error on source {Id}", s.Id); }
        return ImportRunResult.Error(message);
    }

    /// <summary>Mapped candidate before it becomes an entity (carries the precomputed hash).</summary>
    private sealed record MappedCandidate
    {
        public string ExternalId { get; set; } = "";
        public string ContentHash { get; set; } = "";
        public string Title { get; set; } = "";
        public string? Description { get; set; }
        public string CategoryKey { get; set; } = FallbackCategory;
        public string? RawCategory { get; set; }
        public string Status { get; set; } = UnknownStatus;
        public string? RawStatus { get; set; }
        public string? LocationText { get; set; }
        public double? Lat { get; set; }
        public double? Lon { get; set; }
        public Geometry? Geom4326 { get; set; }
        public string LocationPrecision { get; set; } = "unknown";
        public int? PlannedYear { get; set; }
        public decimal? EstimatedValueEur { get; set; }
        public DateTime? SourceDate { get; set; }
        public JsonDocument RawJson { get; set; } = JsonDocument.Parse("{}");
    }
}
