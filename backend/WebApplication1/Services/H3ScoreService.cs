using System.Text.Json;
using System.Text.RegularExpressions;
using Dapper;
using DreamDwell.Configuration;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using Npgsql;

namespace DreamDwell.Services;

/// <summary>
/// Čita precomputed H3 hex scoreove iz PostgreSQL (tablica hex_scores).
/// </summary>
public class H3ScoreService : IH3ScoreService
{
    private readonly string _conn;
    private readonly ILogger<H3ScoreService> _log;
    private readonly ZoneRankingOptions _zoneRanking;
    /// <summary>When request has no version, use ClientScoring:HexScoringVersion (e.g. 1.1), not a hardcoded 1.0.</summary>
    private readonly string _defaultScoringVersion;

    public H3ScoreService(
        IConfiguration cfg,
        IOptions<ZoneRankingOptions> zoneRanking,
        ILogger<H3ScoreService> log)
    {
        _conn = cfg.GetConnectionString("DreamDwellDatabase")
            ?? throw new InvalidOperationException("Connection string 'DreamDwellDatabase' nedostaje.");
        _log = log;
        _zoneRanking = zoneRanking.Value;
        var v = cfg["ClientScoring:HexScoringVersion"]?.Trim();
        _defaultScoringVersion = string.IsNullOrWhiteSpace(v) ? "1.0" : v;
    }

    /// <summary>Samo ključevi kao u DB — sprječava SQL injekciju u dinamičkim fragmentima.</summary>
    private static bool IsSafeAreaKey(string? s)
        => !string.IsNullOrWhiteSpace(s) && Regex.IsMatch(s!.Trim(), @"^[a-zA-Z0-9_]+$");

    private static string EffectiveZoneKey(PrimaryZoneDetectionRule r)
    {
        var zk = (r.ZoneKey ?? "").Trim();
        if (IsSafeAreaKey(zk)) return zk;
        return r.AreaKey.Trim();
    }

    /// <summary>NULL ako nema valjanih pravila.</summary>
    private string? BuildPrimaryZoneDetectionSql()
    {
        var rules = _zoneRanking.PrimaryDetectionOrder;
        if (rules == null || rules.Count == 0)
        {
            rules = new List<PrimaryZoneDetectionRule>
            {
                new() { AreaKey = "city_zagreb", ZoneKey = "city_zagreb" },
                new() { AreaKey = "county_zagrebacka", ZoneKey = "county_zagrebacka_wo_city" },
            };
        }

        var valid = rules.Where(r => IsSafeAreaKey(r.AreaKey)).ToList();
        if (valid.Count == 0) return null;

        var withCols = new List<string>();
        var caseWhen = new List<string>();
        for (var i = 0; i < valid.Count; i++)
        {
            var ak = valid[i].AreaKey.Trim();
            var zk = EffectiveZoneKey(valid[i]);
            if (!IsSafeAreaKey(zk)) zk = ak;
            withCols.Add(
                $"(SELECT geom::geometry FROM \"Admin_areas\" WHERE area_key = '{ak}' LIMIT 1) AS geom_{i}");
            caseWhen.Add($"WHEN geom_{i} IS NOT NULL AND ST_Intersects(geom_{i}, pt) THEN '{zk}'");
        }

        return $"""
            WITH areas AS (
                SELECT
                    {string.Join(",\n            ", withCols)}
            ),
            p AS (SELECT ST_Transform(ST_SetSRID(ST_MakePoint(@Lon, @Lat),4326),3765) AS pt)
            SELECT CASE
                {string.Join("\n                ", caseWhen)}
                ELSE NULL
            END
            FROM areas, p
            """;
    }

    private string HeatmapCityAreaKey()
    {
        var k = (_zoneRanking.HeatmapRankCityAreaKey ?? "").Trim();
        return IsSafeAreaKey(k) ? k : "city_zagreb";
    }

    private string Ver(string? scoringVersion)
        => string.IsNullOrWhiteSpace(scoringVersion) ? _defaultScoringVersion : scoringVersion.Trim();

    private const int MinFallbackResolution = 5;
    private const int MaxFallbackResolution = 15;

    private static IReadOnlyList<int> GetResolutionCandidates(int requestedResolution)
    {
        var candidates = new List<int>();
        if (requestedResolution is >= MinFallbackResolution and <= MaxFallbackResolution)
            candidates.Add(requestedResolution);

        foreach (var fallback in new[] { 10, 9, 8, 7 })
            if (!candidates.Contains(fallback))
                candidates.Add(fallback);

        return candidates;
    }

    private static async Task<List<string>> GetVersionsNewestFirstAsync(NpgsqlConnection conn)
    {
        // scoring_metadata is the source of truth (computed_at ordering)
        try
        {
            var rows = await conn.QueryAsync<string>(
                "SELECT scoring_version FROM scoring_metadata ORDER BY computed_at DESC");
            var list = new List<string>();
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var r in rows)
            {
                var v = (r ?? "").Trim();
                if (v.Length == 0) continue;
                if (seen.Add(v)) list.Add(v);
            }
            if (list.Count > 0) return list;
        }
        catch
        {
            // ignore
        }

        // Fallback: derive versions from hex_scores itself
        try
        {
            var rows = await conn.QueryAsync<string>(
                """
                SELECT scoring_version
                FROM hex_scores
                GROUP BY scoring_version
                ORDER BY MAX(computed_at) DESC NULLS LAST
                """);
            var list = new List<string>();
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var r in rows)
            {
                var v = (r ?? "").Trim();
                if (v.Length == 0) continue;
                if (seen.Add(v)) list.Add(v);
            }
            return list;
        }
        catch
        {
            return new List<string>();
        }
    }

    private static async Task<string?> TryGetLatestVersionAsync(NpgsqlConnection conn)
    {
        // Prefer scoring_metadata (has computed_at ordering), fall back to hex_scores.
        try
        {
            var v = await conn.QueryFirstOrDefaultAsync<string?>(
                "SELECT scoring_version FROM scoring_metadata ORDER BY computed_at DESC LIMIT 1");
            if (!string.IsNullOrWhiteSpace(v))
                return v.Trim();
        }
        catch
        {
            // ignore
        }

        try
        {
            var v = await conn.QueryFirstOrDefaultAsync<string?>(
                "SELECT scoring_version FROM hex_scores ORDER BY computed_at DESC NULLS LAST LIMIT 1");
            return string.IsNullOrWhiteSpace(v) ? null : v.Trim();
        }
        catch
        {
            return null;
        }
    }

    public async Task<HexScoreDto?> GetByCoordinatesAsync(
        double lat, double lon, int resolution, string? scoringVersion = null)
    {
        await using var conn = new NpgsqlConnection(_conn);

        // Proximity lookup — finds hex whose center is nearest to the given point.
        // Uses idx_hex_latlon index via tight bounding box, then sorts by distance.
        // Per-resolution bbox margin: res 10 ~0.001°, res 8 ~0.01°, res 6 ~0.1°
        // We use a safe 0.1° margin covering all resolutions.
        // `total_score IS NOT NULL`: heksagon bez ijednog sadržaja nema ocjenu
        // (precompute ga više ne upisuje kao 5,0 — v. NO_SCORE u precompute.py).
        // Adresa u takvom heksagonu dobiva najbliži heksagon S ocjenom, uz istu
        // provjeru udaljenosti kao i inače; inače bi se vratila nula iz NULL-a.
        // `percentile_rank` bez COALESCE-a: postotak koji ne postoji je null,
        // ne izmišljenih 50 % („bolja od pola lokacija" bez ijednog mjerenja).
        const string sql = """
            SELECT
                h3_index,
                center_lat,
                center_lon,
                total_score,
                percentile_rank,
                score_mobility,
                score_amenities,
                score_education,
                score_health,
                score_environment,
                score_safety,
                category_scores::text AS category_scores_json,
                scoring_version,
                computed_at
            FROM hex_scores
            WHERE resolution = @Res
              AND scoring_version = @Ver
              AND total_score IS NOT NULL
              AND center_lat BETWEEN @Lat - 0.1 AND @Lat + 0.1
              AND center_lon BETWEEN @Lon - 0.1 AND @Lon + 0.1
            ORDER BY (center_lat - @Lat)*(center_lat - @Lat)
                   + (center_lon - @Lon)*(center_lon - @Lon)
            LIMIT 1
            """;

        try
        {
            // Fallback strategy:
            // - Requested valid resolution first, then deduplicated 10 → 9 → 8 → 7.
            // - For each resolution: try requested version (if provided), then newest → older versions from DB.
            var resCandidates = GetResolutionCandidates(resolution);

            var versions = await GetVersionsNewestFirstAsync(conn);
            var versionCandidates = new List<string>();
            var requested = (scoringVersion ?? "").Trim();
            if (!string.IsNullOrWhiteSpace(requested))
                versionCandidates.Add(requested);
            foreach (var v in versions)
                if (!versionCandidates.Contains(v, StringComparer.Ordinal))
                    versionCandidates.Add(v);
            if (versionCandidates.Count == 0)
                versionCandidates.Add(Ver(scoringVersion));

            dynamic? row = null;
            int foundRes = resolution;
            string usedVer = requested.Length > 0 ? requested : Ver(scoringVersion);

            foreach (var res in resCandidates)
            {
                foreach (var ver in versionCandidates)
                {
                    row = await conn.QueryFirstOrDefaultAsync<dynamic>(
                        sql, new { Lat = lat, Lon = lon, Res = res, Ver = ver });
                    if (row != null)
                    {
                        foundRes = res;
                        usedVer = ver;
                        break;
                    }
                }
                if (row != null) break;
            }

            if (row == null) return null;

            // ⚠ PROVJERA UDALJENOSTI — bez nje upit tiho vraća TUĐI hex.
            //
            // Okvir pretrage je ±0,1°, dakle ±11 km, a `ORDER BY … LIMIT 1`
            // uzima najbliži red BEZ obzira koliko je daleko. Kad tražena
            // verzija nema pokrivenost na toj lokaciji (npr. `1.1` ima 4631
            // redaka naspram 114873 u `1.2`), fallback nađe red kilometrima
            // dalje i prikaže ga kao ocjenu OVE adrese.
            //
            // Tako je Gospodska 32 dobila 7,9, dok hexovi koji doista pokrivaju
            // tu točku imaju 9,66 — a nitko to nije mogao vidjeti, jer odgovor
            // ne nosi ni udaljenost ni upozorenje.
            //
            // Granica je ~3 prosječne stranice heksa za tu rezoluciju: dalje od
            // toga to više nije susjedna ćelija nego drugi kraj grada.
            double foundLat = Convert.ToDouble(row.center_lat);
            double foundLon = Convert.ToDouble(row.center_lon);
            double distanceM = HaversineMeters(lat, lon, foundLat, foundLon);
            double maxM = MaxHexDistanceMeters(foundRes);

            if (distanceM > maxM)
            {
                _log.LogWarning(
                    "hexscore: najbliži hex je {Dist:F0} m od tražene točke (granica {Max:F0} m, "
                    + "res {Res}, verzija {Ver}) — nema pokrivenosti, vraćam null umjesto tuđe ocjene.",
                    distanceM, maxM, foundRes, usedVer);
                return null;
            }

            HexScoreDto dto = MapRow(row);

            // UVijek zamijeni CategoryName oznakom iz Categories (UserFriendlyName ili Name) kad je ključ ID —
            // u hex JSON-u iz precompute često stoji tehničko ime; DOCX/PDF koriste istu vrijednost kao prikazno ime.
            var catNames = await LoadCategoryNamesAsync(conn);
            dto = EnrichCategoryDisplayNames(dto, catNames);

            // Zone percentiles: Grad Zagreb vs Županija (precomputed u hex_zone_ranks)
            try
            {
                var h3 = (string)row.h3_index;
                var zr = await conn.QueryAsync<dynamic>(
                    """
                    SELECT zone_key, percentile_rank
                    FROM hex_zone_ranks
                    WHERE h3_index = @H3 AND resolution = @Res AND scoring_version = @Ver
                    """,
                    new { H3 = h3, Res = foundRes, Ver = usedVer });

                var dict = new Dictionary<string, double>(StringComparer.Ordinal);
                foreach (var x in zr)
                {
                    try
                    {
                        string? key = x.zone_key as string;
                        if (string.IsNullOrWhiteSpace(key)) continue;
                        // Zona bez ranga se izostavlja — ne upisuje se 50 %.
                        if (x.percentile_rank is null) continue;
                        dict[key] = Convert.ToDouble(x.percentile_rank);
                    }
                    catch
                    {
                        // ignore malformed row
                    }
                }

                // determine primary zone by point-in-polygon using Admin_areas (+ ClientScoring:ZoneRanking)
                string? primary = null;
                var primarySql = BuildPrimaryZoneDetectionSql();
                if (primarySql != null)
                {
                    primary = await conn.QueryFirstOrDefaultAsync<string?>(primarySql, new { Lat = lat, Lon = lon });
                }

                return dto with { ZonePercentiles = dict, PrimaryZoneKey = primary };
            }
            catch
            {
                return dto;
            }
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "GetByCoordinates ({Lat},{Lon})", lat, lon);
            return null;
        }
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<HexScoreDto?>> GetBatchForCompareAsync(
        IReadOnlyList<(double Lat, double Lon)> points,
        int resolution,
        string? scoringVersion = null,
        CancellationToken cancellationToken = default)
    {
        if (points.Count == 0)
            return Array.Empty<HexScoreDto?>();

        var ver = Ver(scoringVersion);
        var resolutionCandidates = GetResolutionCandidates(resolution);

        var ords = new int[points.Count];
        var lats = new double[points.Count];
        var lons = new double[points.Count];
        for (var i = 0; i < points.Count; i++)
        {
            ords[i] = i;
            lats[i] = points[i].Lat;
            lons[i] = points[i].Lon;
        }

        await using var conn = new NpgsqlConnection(_conn);
        await conn.OpenAsync(cancellationToken);

        // h3-pg ≥ 4.2.3: h3_latlng_to_cell(geometry); starije: h3_lat_lng_to_cell(lat, lon, res)
        const string sqlLatLngGeom = """
            WITH pts AS (
                SELECT
                    u.ord,
                    u.lat,
                    u.lon,
                    h3_latlng_to_cell(ST_SetSRID(ST_MakePoint(u.lon, u.lat), 4326), @Res)::text AS cell_id
                FROM unnest(@Ords::int[], @Lats::float8[], @Lons::float8[]) AS u(ord, lat, lon)
            )
            SELECT
                p.ord,
                hs.h3_index,
                hs.center_lat,
                hs.center_lon,
                hs.total_score,
                hs.percentile_rank,
                hs.score_mobility,
                hs.score_amenities,
                hs.score_education,
                hs.score_health,
                hs.score_environment,
                hs.score_safety,
                hs.category_scores::text AS category_scores_json,
                hs.scoring_version,
                hs.computed_at
            FROM pts p
            LEFT JOIN hex_scores hs
              ON hs.h3_index = p.cell_id
             AND hs.scoring_version = @Ver
             AND hs.total_score IS NOT NULL
            ORDER BY p.ord
            """;

        const string sqlLatLngLegacy = """
            WITH pts AS (
                SELECT
                    u.ord,
                    u.lat,
                    u.lon,
                    h3_lat_lng_to_cell(u.lat, u.lon, @Res)::text AS cell_id
                FROM unnest(@Ords::int[], @Lats::float8[], @Lons::float8[]) AS u(ord, lat, lon)
            )
            SELECT
                p.ord,
                hs.h3_index,
                hs.center_lat,
                hs.center_lon,
                hs.total_score,
                hs.percentile_rank,
                hs.score_mobility,
                hs.score_amenities,
                hs.score_education,
                hs.score_health,
                hs.score_environment,
                hs.score_safety,
                hs.category_scores::text AS category_scores_json,
                hs.scoring_version,
                hs.computed_at
            FROM pts p
            LEFT JOIN hex_scores hs
              ON hs.h3_index = p.cell_id
             AND hs.scoring_version = @Ver
             AND hs.total_score IS NOT NULL
            ORDER BY p.ord
            """;

        try
        {
            var byOrd = new Dictionary<int, dynamic>();
            foreach (var candidateResolution in resolutionCandidates)
            {
                List<dynamic> rows;
                try
                {
                    rows = (await conn.QueryAsync<dynamic>(
                        new CommandDefinition(
                            sqlLatLngGeom,
                            new { Ords = ords, Lats = lats, Lons = lons, Res = candidateResolution, Ver = ver },
                            cancellationToken: cancellationToken))).ToList();
                }
                catch (Exception ex) when (IsPostgresUndefinedH3Function(ex))
                {
                    rows = (await conn.QueryAsync<dynamic>(
                        new CommandDefinition(
                            sqlLatLngLegacy,
                            new { Ords = ords, Lats = lats, Lons = lons, Res = candidateResolution, Ver = ver },
                            cancellationToken: cancellationToken))).ToList();
                }

                foreach (var row in rows)
                {
                    var ord = Convert.ToInt32(row.ord);
                    if (row.h3_index is not null && !byOrd.ContainsKey(ord))
                        byOrd[ord] = row;
                }

                if (byOrd.Count == points.Count)
                    break;
            }

            var result = new HexScoreDto?[points.Count];
            for (var i = 0; i < points.Count; i++)
            {
                if (!byOrd.TryGetValue(i, out var r) || r.h3_index is null)
                {
                    result[i] = null;
                    continue;
                }

                result[i] = MapRow(r);
            }

            var catNames = await LoadCategoryNamesAsync(conn);
            if (catNames.Count > 0)
            {
                for (var i = 0; i < result.Length; i++)
                {
                    if (result[i] is { } h)
                        result[i] = EnrichCategoryDisplayNames(h, catNames);
                }
            }

            return result;
        }
        catch (Exception ex) when (IsPostgresUndefinedH3Function(ex))
        {
            _log.LogWarning(ex, "Batch hex lookup: nema kompatibilne h3_* funkcije u SQL-u — fallback na pojedinačne upite.");
            return await GetBatchForCompareFallbackParallelAsync(points, resolution, scoringVersion);
        }
    }

    private static bool IsPostgresUndefinedH3Function(Exception ex)
    {
        for (var e = ex; e != null; e = e.InnerException)
        {
            if (e is PostgresException pg && pg.SqlState == "42883")
            {
                var m = pg.Message ?? "";
                if (m.Contains("h3_", StringComparison.OrdinalIgnoreCase))
                    return true;
            }

            var msg = e.Message ?? "";
            if (msg.Contains("42883", StringComparison.Ordinal) && msg.Contains("h3_", StringComparison.OrdinalIgnoreCase))
                return true;
        }

        return false;
    }

    /// <summary>
    /// Sporiji fallback ako ni h3_latlng_to_cell ni h3_lat_lng_to_cell nisu dostupni u SQL-u (ograničeni paralelizam po chunkovima).
    /// </summary>
    private async Task<IReadOnlyList<HexScoreDto?>> GetBatchForCompareFallbackParallelAsync(
        IReadOnlyList<(double Lat, double Lon)> points,
        int resolution,
        string? scoringVersion)
    {
        var result = new HexScoreDto?[points.Count];
        const int chunkSize = 12;
        for (var offset = 0; offset < points.Count; offset += chunkSize)
        {
            var n = Math.Min(chunkSize, points.Count - offset);
            var tasks = new Task<HexScoreDto?>[n];
            for (var j = 0; j < n; j++)
            {
                var idx = offset + j;
                var (lat, lon) = points[idx];
                tasks[j] = GetByCoordinatesAsync(lat, lon, resolution, scoringVersion);
            }

            var batch = await Task.WhenAll(tasks);
            for (var j = 0; j < n; j++)
                result[offset + j] = batch[j];
        }

        return result;
    }

    public async Task<List<HexHeatmapDto>> GetHeatmapAsync(
        double s, double w, double n, double e, int res, string? scoringVersion = null, string? rankScope = null)
    {
        var v = Ver(scoringVersion);
        var scope = NormalizeHeatmapRankScope(rankScope);

        await using var conn = new NpgsqlConnection(_conn);

        var sql = scope switch
        {
            HeatmapRankScope.Viewport => """
                SELECT
                    h3_index,
                    center_lat,
                    center_lon,
                    total_score,
                    (100.0 * PERCENT_RANK() OVER (ORDER BY total_score)) AS percentile_rank,
                    score_mobility,
                    score_amenities,
                    score_education,
                    score_health,
                    score_environment,
                    score_safety,
                    h3_cell_to_boundary(h3_index::h3index)::text AS boundary,
                    NTILE(10) OVER (ORDER BY total_score) AS decile
                FROM hex_scores
                WHERE resolution = @Res
                  AND scoring_version = @Ver
                  AND total_score IS NOT NULL
                  AND center_lat BETWEEN @S AND @N
                  AND center_lon BETWEEN @W AND @E
                ORDER BY total_score DESC NULLS LAST
                LIMIT 5000
                """,
            HeatmapRankScope.CityZagreb => $"""
                WITH city_geom AS (
                    SELECT geom FROM "Admin_areas" WHERE area_key = '{HeatmapCityAreaKey()}' LIMIT 1
                ),
                city_ranked AS (
                    SELECT
                        hs.h3_index,
                        NTILE(10) OVER (ORDER BY hs.total_score) AS decile,
                        (100.0 * PERCENT_RANK() OVER (ORDER BY hs.total_score)) AS pct_city
                    FROM hex_scores hs
                    INNER JOIN city_geom cg ON ST_Intersects(
                        cg.geom,
                        ST_Transform(ST_SetSRID(ST_MakePoint(hs.center_lon, hs.center_lat), 4326), 3765)
                    )
                    WHERE hs.resolution = @Res
                      AND hs.scoring_version = @Ver
                      AND hs.total_score IS NOT NULL
                )
                SELECT
                    hs.h3_index,
                    hs.center_lat,
                    hs.center_lon,
                    hs.total_score,
                    COALESCE(cr.pct_city, hs.percentile_rank) AS percentile_rank,
                    hs.score_mobility,
                    hs.score_amenities,
                    hs.score_education,
                    hs.score_health,
                    hs.score_environment,
                    hs.score_safety,
                    h3_cell_to_boundary(hs.h3_index::h3index)::text AS boundary,
                    COALESCE(cr.decile, 0) AS decile
                FROM hex_scores hs
                LEFT JOIN city_ranked cr ON cr.h3_index = hs.h3_index
                WHERE hs.resolution = @Res
                  AND hs.scoring_version = @Ver
                  AND hs.total_score IS NOT NULL
                  AND hs.center_lat BETWEEN @S AND @N
                  AND hs.center_lon BETWEEN @W AND @E
                ORDER BY hs.total_score DESC NULLS LAST
                LIMIT 5000
                """,
            _ => """
                SELECT
                    h3_index,
                    center_lat,
                    center_lon,
                    total_score,
                    percentile_rank,
                    score_mobility,
                    score_amenities,
                    score_education,
                    score_health,
                    score_environment,
                    score_safety,
                    boundary,
                    decile
                FROM (
                    SELECT
                        h3_index,
                        center_lat,
                        center_lon,
                        total_score,
                        percentile_rank,
                        score_mobility,
                        score_amenities,
                        score_education,
                        score_health,
                        score_environment,
                        score_safety,
                        h3_cell_to_boundary(h3_index::h3index)::text AS boundary,
                        NTILE(10) OVER (
                            PARTITION BY resolution, scoring_version
                            ORDER BY total_score
                        ) AS decile
                    FROM hex_scores
                    WHERE resolution = @Res
                      AND scoring_version = @Ver
                      AND total_score IS NOT NULL
                ) t
                WHERE center_lat BETWEEN @S AND @N
                  AND center_lon BETWEEN @W AND @E
                ORDER BY total_score DESC NULLS LAST
                LIMIT 5000
                """
        };

        var rows = await conn.QueryAsync<dynamic>(sql,
            new { S = s, W = w, N = n, E = e, Res = res, Ver = v });

        return rows.Select(MapHeatmapRow).ToList();
    }

    private static HexHeatmapDto MapHeatmapRow(dynamic r) => new(
        H3Index: (string)r.h3_index,
        CenterLat: Convert.ToDouble(r.center_lat),
        CenterLon: Convert.ToDouble(r.center_lon),
        TotalScore: Convert.ToDouble(r.total_score),
        PercentileRank: Convert.ToDouble(r.percentile_rank),
        Decile: (int)(long)r.decile,
        ScoreMobility: ToDouble(r.score_mobility),
        ScoreAmenities: ToDouble(r.score_amenities),
        ScoreEducation: ToDouble(r.score_education),
        ScoreHealth: ToDouble(r.score_health),
        ScoreEnvironment: ToDouble(r.score_environment),
        ScoreSafety: ToDouble(r.score_safety),
        Boundary: r.boundary as string
    );

    private enum HeatmapRankScope { Global, Viewport, CityZagreb }

    private static HeatmapRankScope NormalizeHeatmapRankScope(string? rankScope)
    {
        var s = rankScope?.Trim().ToLowerInvariant();
        return s switch
        {
            "viewport" or "extent" or "bbox" or "visible" => HeatmapRankScope.Viewport,
            "city" or "city_zagreb" or "zagreb" or "grad_zagreb" => HeatmapRankScope.CityZagreb,
            _ => HeatmapRankScope.Global,
        };
    }

    public async Task<List<HexScoreDto>> GetTopAsync(
        int n, string dimension, int resolution, string? scoringVersion = null)
    {
        var v = Ver(scoringVersion);

        var orderBy = dimension.ToLowerInvariant() switch
        {
            "mobility" => "score_mobility",
            "amenities" => "score_amenities",
            "education" => "score_education",
            "health" => "score_health",
            "environment" => "score_environment",
            "safety" => "score_safety",
            _ => "total_score",
        };

        await using var conn = new NpgsqlConnection(_conn);

        var rows = await conn.QueryAsync<dynamic>(
            $"""
            SELECT
                h3_index, center_lat, center_lon,
                total_score,
                percentile_rank,
                score_mobility, score_amenities, score_education,
                score_health, score_environment, score_safety,
                category_scores::text AS category_scores_json,
                scoring_version, computed_at
            FROM hex_scores
            WHERE resolution = @Res
              AND scoring_version = @Ver
              AND total_score IS NOT NULL
            ORDER BY {orderBy} DESC NULLS LAST
            LIMIT @N
            """,
            new { Res = resolution, Ver = v, N = n });

        return rows.Select(MapRow).ToList()!;
    }

    /// <param name="zoneKey">
    /// Kad je zadan (npr. <c>city_zagreb</c>), statistika se računa SAMO nad
    /// heksagonima te zone. Bez njega ide nad cijelom mrežom.
    ///
    /// Zašto to uopće treba: mreža pokriva cijelu županiju, a ona je većinom
    /// polja i šume bez ijednog sadržaja — prosjek cijele mreže je 2,9/10.
    /// Uz gradsku adresu to daje „top 1 %", što je usporedba s pola milijuna
    /// praznih ćelija, a ne s lokacijama koje bi kupac stvarno razmatrao.
    /// Zonska statistika i zonski percentil moraju doći iz ISTOG skupa, inače
    /// u izvještaju stoje jedan pokraj drugoga i mjere različite stvari.
    /// </param>
    public async Task<HexStatsDto> GetStatsAsync(
        int resolution, string? scoringVersion = null, string? zoneKey = null)
    {
        var v = Ver(scoringVersion);
        var scoped = !string.IsNullOrWhiteSpace(zoneKey);

        await using var conn = new NpgsqlConnection(_conn);
        var row = await conn.QueryFirstOrDefaultAsync<dynamic>(
            scoped
            ? """
              SELECT
                  COUNT(*)                               AS hex_count,
                  ROUND(AVG(hs.total_score)::numeric, 2) AS avg_score,
                  MIN(hs.total_score)                    AS min_score,
                  MAX(hs.total_score)                    AS max_score,
                  MAX(hs.scoring_version)                AS latest_version,
                  MAX(hs.computed_at)                    AS last_computed
              FROM hex_scores hs
              JOIN hex_zone_ranks zr
                ON zr.h3_index        = hs.h3_index
               AND zr.resolution      = hs.resolution
               AND zr.scoring_version = hs.scoring_version
              WHERE hs.resolution = @Res
                AND hs.scoring_version = @Ver
                AND hs.total_score IS NOT NULL
                AND zr.zone_key = @Zone
              """
            : """
              SELECT
                  COUNT(*)                            AS hex_count,
                  ROUND(AVG(total_score)::numeric, 2) AS avg_score,
                  MIN(total_score)                    AS min_score,
                  MAX(total_score)                    AS max_score,
                  MAX(scoring_version)                AS latest_version,
                  MAX(computed_at)                    AS last_computed
              FROM hex_scores
              WHERE resolution = @Res
                AND scoring_version = @Ver
                AND total_score IS NOT NULL
              """,
            new { Res = resolution, Ver = v, Zone = zoneKey });

        if (row == null)
            return new HexStatsDto(0, 0, 0, 0, "—", null);

        return new HexStatsDto(
            HexCount: (int)(long)row.hex_count,
            AvgScore: row.avg_score is null ? 0 : Convert.ToDouble(row.avg_score),
            MinScore: row.min_score is null ? 0 : Convert.ToDouble(row.min_score),
            MaxScore: row.max_score is null ? 0 : Convert.ToDouble(row.max_score),
            LatestVersion: (string)(row.latest_version ?? v),
            LastComputed: (DateTime?)row.last_computed
        );
    }

    private static HexScoreDto MapRow(dynamic r)
    {
        var cats = new Dictionary<string, CategoryHexScoreDto>();
        var json = r.category_scores_json as string;
        if (!string.IsNullOrEmpty(json))
        {
            try
            {
                var parsed = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(json);
                if (parsed != null)
                {
                    foreach (var (k, v) in parsed)
                    {
                        if (k.StartsWith("__", StringComparison.Ordinal))
                            continue;
                        cats[k] = MapCategoryElement(v);
                    }
                }
            }
            catch
            {
                /* bez category breakdown */
            }
        }

        return new HexScoreDto(
            H3Index: (string)r.h3_index,
            CenterLat: Convert.ToDouble(r.center_lat),
            CenterLon: Convert.ToDouble(r.center_lon),
            TotalScore: Convert.ToDouble(r.total_score),
            // `Convert.ToDouble(null)` je 0 — „bolja od 0 %" umjesto „nema podatka".
            PercentileRank: ToDouble(r.percentile_rank),
            ScoreMobility: ToDouble(r.score_mobility),
            ScoreAmenities: ToDouble(r.score_amenities),
            ScoreEducation: ToDouble(r.score_education),
            ScoreHealth: ToDouble(r.score_health),
            ScoreEnvironment: ToDouble(r.score_environment),
            ScoreSafety: ToDouble(r.score_safety),
            CategoryScores: cats,
            ScoringVersion: (string)r.scoring_version,
            ComputedAt: (DateTime)r.computed_at
        );
    }

    private static CategoryHexScoreDto MapCategoryElement(JsonElement v)
    {
        double score = 5.0;
        int count = 0;
        double? nearestKm = null;
        double quality = 0.5;
        var method = "";
        var isNegative = false;
        var categoryName = "";

        if (v.ValueKind == JsonValueKind.Object)
        {
            if (v.TryGetProperty("score", out var s)) score = s.GetDouble();
            else if (v.TryGetProperty("Score", out var s2)) score = s2.GetDouble();

            if (v.TryGetProperty("count", out var c)) count = c.GetInt32();
            else if (v.TryGetProperty("Count", out var c2)) count = c2.GetInt32();

            if (v.TryGetProperty("nearest_km", out var nk) && nk.ValueKind != JsonValueKind.Null)
                nearestKm = nk.GetDouble();
            else if (v.TryGetProperty("nearestKm", out var nkCamel) && nkCamel.ValueKind != JsonValueKind.Null)
                nearestKm = nkCamel.GetDouble();
            else if (v.TryGetProperty("nearestDistanceKm", out var nk2) && nk2.ValueKind != JsonValueKind.Null)
                nearestKm = nk2.GetDouble();
            else if (v.TryGetProperty("NearestDistanceKm", out var nk3) && nk3.ValueKind != JsonValueKind.Null)
                nearestKm = nk3.GetDouble();

            if (v.TryGetProperty("quality", out var q)) quality = q.GetDouble();
            else if (v.TryGetProperty("Quality", out var q2)) quality = q2.GetDouble();

            if (v.TryGetProperty("category_name", out var cn) && cn.ValueKind == JsonValueKind.String)
                categoryName = cn.GetString() ?? "";
            else if (v.TryGetProperty("categoryName", out var cn2) && cn2.ValueKind == JsonValueKind.String)
                categoryName = cn2.GetString() ?? "";
            else if (v.TryGetProperty("CategoryName", out var cn3) && cn3.ValueKind == JsonValueKind.String)
                categoryName = cn3.GetString() ?? "";

            if (v.TryGetProperty("method", out var m) && m.ValueKind == JsonValueKind.String)
                method = m.GetString() ?? "";
            else if (v.TryGetProperty("Method", out var m2) && m2.ValueKind == JsonValueKind.String)
                method = m2.GetString() ?? "";

            if (v.TryGetProperty("is_negative", out var neg)) isNegative = neg.GetBoolean();
            else if (v.TryGetProperty("isNegative", out var neg2)) isNegative = neg2.GetBoolean();
            else if (v.TryGetProperty("IsNegative", out var neg3)) isNegative = neg3.GetBoolean();
        }

        return new CategoryHexScoreDto(score, count, nearestKm, quality, method, isNegative, categoryName);
    }

    /// <summary>
    /// Postavlja <see cref="CategoryHexScoreDto.CategoryName"/> na prikazno ime iz tablice Categories
    /// (<c>COALESCE(UserFriendlyName, Name)</c>) za sve ključeve koji su numerički ID kategorije.
    /// </summary>
    private static HexScoreDto EnrichCategoryDisplayNames(HexScoreDto dto, Dictionary<int, string> catNames)
    {
        if (catNames.Count == 0 || dto.CategoryScores.Count == 0)
            return dto;

        var enriched = dto.CategoryScores.ToDictionary(
            kv => kv.Key,
            kv =>
            {
                if (int.TryParse(kv.Key, out var id)
                    && catNames.TryGetValue(id, out var displayName)
                    && !string.IsNullOrWhiteSpace(displayName))
                    return kv.Value with { CategoryName = displayName };
                return kv.Value;
            });

        return dto with { CategoryScores = enriched };
    }

    // Fetch display labels from Categories (UserFriendlyName when set, else Name).
    private static async Task<Dictionary<int, string>> LoadCategoryNamesAsync(NpgsqlConnection conn)
    {
        try
        {
            var rows = await conn.QueryAsync<dynamic>(@"
                SELECT ""Id"",
                       COALESCE(NULLIF(TRIM(""UserFriendlyName""), ''), ""Name"") AS ""DisplayName""
                FROM ""Categories""");
            return rows.ToDictionary(r => (int)r.Id, r => (string)(r.DisplayName ?? ""));
        }
        catch { return new Dictionary<int, string>(); }
    }

    public async Task<List<string>> GetVersionsAsync()
    {
        await using var conn = new NpgsqlConnection(_conn);
        var rows = await conn.QueryAsync<string>(
            "SELECT scoring_version FROM scoring_metadata ORDER BY computed_at DESC");
        return rows.ToList();
    }

    private static double? ToDouble(dynamic? val)
        => val is null ? null : Convert.ToDouble(val);

    /// <summary>
    /// Najveća prihvatljiva udaljenost od tražene točke do središta heksa.
    ///
    /// Otprilike tri prosječne stranice H3 ćelije za tu rezoluciju
    /// (res 10 ≈ 66 m, res 9 ≈ 174 m, res 8 ≈ 461 m, res 7 ≈ 1,22 km).
    /// Dalje od toga rezultat više nije „ćelija u kojoj je adresa" nego
    /// najbliži red koji je upit uspio naći — a to nije isto.
    /// </summary>
    private static double MaxHexDistanceMeters(int resolution) => resolution switch
    {
        >= 10 => 200,
        9     => 520,
        8     => 1_400,
        _     => 3_700,
    };

    /// <summary>Udaljenost u metrima; dovoljno točno za provjeru pokrivenosti.</summary>
    private static double HaversineMeters(double lat1, double lon1, double lat2, double lon2)
    {
        const double R = 6_371_000.0;
        double dLat = (lat2 - lat1) * Math.PI / 180.0;
        double dLon = (lon2 - lon1) * Math.PI / 180.0;
        double a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2)
                 + Math.Cos(lat1 * Math.PI / 180.0) * Math.Cos(lat2 * Math.PI / 180.0)
                 * Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
        return 2 * R * Math.Asin(Math.Min(1.0, Math.Sqrt(a)));
    }
}
