using Dapper;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Npgsql;

namespace DreamDwell.Services;

/// <summary>
/// Područje koje kupčeva stranica pokriva (<c>Customer:ServiceArea</c>).
/// Početne vrijednosti u appsettings su za Zagreb; drugi grad upisuje svoje
/// ključeve, kod se ne mijenja.
/// </summary>
public class ServiceAreaOptions
{
    public const string SectionName = "Customer:ServiceArea";

    /// <summary>
    /// <c>area_key</c> poligona iz tablice <c>"Admin_areas"</c>; područje je njihova
    /// UNIJA. Prazno = bez ograničenja.
    /// </summary>
    public List<string> AreaKeys { get; set; } = new();

    /// <summary>Kako se područje zove kupcu („Grad Zagreb i Zagrebačka županija").</summary>
    public string? Label { get; set; }
}

/// <summary>Pravokutnik u WGS84 — za Nominatimov <c>viewbox</c>.</summary>
public readonly record struct GeoBounds(double West, double South, double East, double North);

/// <summary>
/// Je li točka u području koje pokrivamo.
///
/// ZAŠTO POLIGONI, A NE PRAVOKUTNIK
/// ────────────────────────────────
/// Pravokutnik oko Grada Zagreba i Zagrebačke županije zahvaća dijelove
/// Krapinsko-zagorske, Sisačko-moslavačke i Karlovačke županije te Slovenije.
/// Kupac bi dobio prijedlog iz Krapine i analizu koju ne podržavamo. Pravokutnik
/// zato služi SAMO kao grubi filtar za geokoder (<see cref="GetBoundsAsync"/>);
/// odluku donose poligoni (<see cref="ContainsAsync"/>).
///
/// ZAŠTO "Admin_areas"
/// ───────────────────
/// Isti poligoni već određuju zonu za hex percentile (<c>H3ScoreService</c>,
/// <c>precompute.py</c>). Drugi izvor istine za „je li adresa u Zagrebu" značio
/// bi da percentil i dopuštenje analize mogu reći različito za istu točku.
/// </summary>
public interface IServiceArea
{
    /// <summary>false = nijedan <c>area_key</c> nije konfiguriran; sve je dopušteno.</summary>
    bool IsRestricted { get; }

    /// <summary>Naziv za kupca, ili null.</summary>
    string? Label { get; }

    /// <summary>
    /// Omeđujući pravokutnik područja u WGS84. Null kad je
    /// <see cref="IsRestricted"/> false, ILI kad je područje konfigurirano a
    /// poligona za te ključeve nema — kvar podataka, pri kojem pozivatelj ne
    /// smije ništa tretirati kao dopušteno.
    /// </summary>
    Task<GeoBounds?> GetBoundsAsync(CancellationToken ct = default);

    /// <summary>Za svaku točku: je li unutar područja. Isti redoslijed kao ulaz.</summary>
    Task<IReadOnlyList<bool>> ContainsAsync(
        IReadOnlyList<(double Lat, double Lon)> points, CancellationToken ct = default);
}

public sealed class ServiceArea : IServiceArea
{
    private static readonly TimeSpan BoundsCacheFor = TimeSpan.FromHours(1);

    // SRID se čita iz poligona, ne zakucava: druga država ima drugu projekciju.
    // Jedan upit za sve točke — prijedlozi ih šalju do deset odjednom.
    private const string ContainsSql = """
        SELECT EXISTS (
            SELECT 1
            FROM "Admin_areas" a
            WHERE a.area_key = ANY(@Keys)
              AND ST_Intersects(
                    a.geom::geometry,
                    ST_Transform(ST_SetSRID(ST_MakePoint(t.lon, t.lat), 4326), ST_SRID(a.geom::geometry)))
        ) AS inside
        FROM unnest(@Lats::double precision[], @Lons::double precision[]) WITH ORDINALITY AS t(lat, lon, ord)
        ORDER BY t.ord
        """;

    private const string BoundsSql = """
        SELECT ST_XMin(e) AS West, ST_YMin(e) AS South, ST_XMax(e) AS East, ST_YMax(e) AS North
        FROM (
            SELECT ST_Extent(ST_Transform(a.geom::geometry, 4326)) AS e
            FROM "Admin_areas" a
            WHERE a.area_key = ANY(@Keys)
        ) x
        """;

    private readonly string _conn;
    private readonly string[] _keys;
    private readonly IMemoryCache _cache;
    private readonly ILogger<ServiceArea> _log;

    public ServiceArea(
        IConfiguration cfg,
        IOptions<ServiceAreaOptions> options,
        IMemoryCache cache,
        ILogger<ServiceArea> log)
    {
        _conn = cfg.GetConnectionString("DreamDwellDatabase")
            ?? throw new InvalidOperationException("Connection string 'DreamDwellDatabase' nedostaje.");
        _keys = (options.Value.AreaKeys ?? new List<string>())
            .Where(k => !string.IsNullOrWhiteSpace(k))
            .Select(k => k.Trim())
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        Label = string.IsNullOrWhiteSpace(options.Value.Label) ? null : options.Value.Label.Trim();
        _cache = cache;
        _log = log;
    }

    public bool IsRestricted => _keys.Length > 0;

    public string? Label { get; }

    private sealed class BoundsRow
    {
        public double? West { get; set; }
        public double? South { get; set; }
        public double? East { get; set; }
        public double? North { get; set; }
    }

    public async Task<GeoBounds?> GetBoundsAsync(CancellationToken ct = default)
    {
        if (!IsRestricted) return null;

        var cacheKey = "service-area-bounds|" + string.Join(',', _keys);
        if (_cache.TryGetValue<GeoBounds>(cacheKey, out var cached)) return cached;

        await using var conn = new NpgsqlConnection(_conn);
        var row = await conn.QuerySingleOrDefaultAsync<BoundsRow>(
            new CommandDefinition(BoundsSql, new { Keys = _keys }, cancellationToken: ct));

        if (row?.West == null || row.South == null || row.East == null || row.North == null)
        {
            // NE kešira se: kad se poligoni učitaju, područje mora proraditi bez restarta.
            _log.LogError(
                "Područje usluge je konfigurirano ({Keys}), ali u \"Admin_areas\" nema poligona za te ključeve — prijedlozi i analize su blokirani dok se to ne popravi",
                string.Join(", ", _keys));
            return null;
        }

        var bounds = new GeoBounds(row.West.Value, row.South.Value, row.East.Value, row.North.Value);
        _cache.Set(cacheKey, bounds, BoundsCacheFor);
        return bounds;
    }

    public async Task<IReadOnlyList<bool>> ContainsAsync(
        IReadOnlyList<(double Lat, double Lon)> points, CancellationToken ct = default)
    {
        if (points.Count == 0) return Array.Empty<bool>();
        if (!IsRestricted) return points.Select(_ => true).ToArray();

        await using var conn = new NpgsqlConnection(_conn);
        var rows = (await conn.QueryAsync<bool>(new CommandDefinition(
            ContainsSql,
            new
            {
                Keys = _keys,
                Lats = points.Select(p => p.Lat).ToArray(),
                Lons = points.Select(p => p.Lon).ToArray(),
            },
            cancellationToken: ct))).ToList();

        if (rows.Count != points.Count)
            throw new InvalidOperationException(
                $"ServiceArea: očekivano {points.Count} odgovora, dobiveno {rows.Count}.");

        return rows;
    }
}
