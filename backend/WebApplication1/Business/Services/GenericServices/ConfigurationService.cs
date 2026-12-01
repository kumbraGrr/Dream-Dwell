using Business.Services.Geom;
using Core.Geo;
using Core.Infrastructure.External.Routing.Valhalla.Isochrone;
using Core.Infrastructure.Data.Models;
using Core.Infrastructure.External.Interface;
using Core.Infrastructure.Repositories.Generic;
using Core.Models.Generic;
using Core.Services.DataServices;
using Core.Services.TransformService;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO;
using Serilog;

namespace Business.Services.GenericServices;

public class ConfigurationService : IConfigurationService
{
    private readonly IConfigurationRepository _configurationRepository;
    private readonly IGenericPointWithConfigRepository _genericPointWithConfigRepository;
    private readonly IRoutingClient _routingClient;
    private readonly IIsochroneService _isochroneService;
    public ConfigurationService(
        IConfigurationRepository configurationRepository,
        IGenericPointWithConfigRepository genericPointWithConfigRepository,
        IRoutingClient routingClient,
        IIsochroneService isochroneService)
    {
        _configurationRepository = configurationRepository;
        _genericPointWithConfigRepository = genericPointWithConfigRepository;
        _routingClient = routingClient;
        _isochroneService = isochroneService;
    }

    public Task<bool> Add()
    {
        throw new NotImplementedException();
    }

    public Task<bool> Delete()
    {
        throw new NotImplementedException();
    }

    public Task<bool> Get()
    {
        throw new NotImplementedException();
    }


    public async Task<List<ConfigurationModel>> GetAllTyped()
    {
        return await _configurationRepository.GetAllTyped();
    }

    public async Task<List<ConfigurationModel>> GetAllTypedPoints()
    {
        return await _configurationRepository.GetAllTypedPoints();
    }

    public async Task<List<ConfigurationModel>> GetAllTypedPolygonPoints()
    {
        return await _configurationRepository.GetAllTypedPolygonPoints();
    }

    public async Task<List<ConfigurationModel>> GetAllTypedLines()
    {
        return await _configurationRepository.GetAllTypedLines();
    }

    public async Task<List<ConfigurationModel>> GetAllTypedAreas()
    {
        return await _configurationRepository.GetAllTypedAreas();
    }

    public async Task<ConfigurationModel?> GetTypedById(int id)
    {
        return await _configurationRepository.GetTypedById(id);
    }

    public async Task<ConfigurationModel> CreateTyped(ConfigurationModel config)
    {
        return await _configurationRepository.AddTyped(config);
    }

    public async Task<ConfigurationModel?> UpdateTyped(int id, ConfigurationModel config)
    {
        return await _configurationRepository.UpdateTyped(id, config);
    }

    public async Task<bool> DeleteTyped(int id)
    {
        return await _configurationRepository.DeleteTyped(id);
    }

    public Task<bool> Update()
    {
        throw new NotImplementedException();
    }

    /// <summary>
    /// Prostorni filtar koji SMIJE koristiti GiST indeks na <c>geom</c>.
    ///
    /// Prije je stajalo <c>ST_Within(ST_SetSRID(geom, 3765), …)</c>: funkcija
    /// nad stupcem znači da se indeks nikad ne koristi, pa je svaki upit bio
    /// puni sken tablice (POI_fresh: procijenjeni trošak 1,77 M naspram 34 s
    /// indeksom). Sada traženi poligon dobiva SRID SAME TABLICE
    /// (<c>Find_SRID</c>) — koordinate se uspoređuju jednako kao prije (ni
    /// tada se ništa nije transformiralo, samo prepisivao SRID), a stupac ostaje
    /// gol. Provjereno 27. 10. 2026.: isti broj redaka u svih 54 konfigurirane
    /// tablice. Tablica bez indeksa radi kao i dosad; indekse dodaje
    /// backend/Commands/add-gist-index-config-tables.sql.
    ///
    /// <c>(SELECT Find_SRID(…))</c> u podupitu NAMJERNO: gol poziv je STABLE
    /// funkcija koju sekvencijalni sken računa za SVAKI redak (Grass: 1,8 s
    /// naspram 0,08 s); podupit postaje InitPlan, izračuna se jednom i i dalje
    /// smije u uvjet indeksa.
    /// </summary>
    private static string SpatialPredicate(string fn, string tableName)
        => $"{fn}(geom, ST_SetSRID(ST_GeomFromText(@p0), (SELECT Find_SRID('public', '{tableName.Replace("'", "''")}', 'geom'))))";

    public string BuildQuery(string tableName, List<string> columnNames)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));
        foreach (var col in columnNames ?? Enumerable.Empty<string>())
            if (!IsValidColumnName(col))
                throw new ArgumentException($"Invalid column name: {col}");

        if (string.IsNullOrWhiteSpace(tableName) || (columnNames?.Count ?? 0) == 0)
        {
            throw new ArgumentException("Invalid table name or column names.");
        }

        char quote = '"';
        var columnNamesWithQuotes = (columnNames ?? Enumerable.Empty<string>()).Select(x => $"{quote}{x}{quote}");

        string columns = string.Join(", ", columnNamesWithQuotes);

        // Build the SQL query
        return $@"
            SELECT {columns}, ST_AsText(geom) as geom
            FROM public.{quote}{tableName}{quote}
            WHERE {SpatialPredicate("ST_Within", tableName)}";
    }

    public string BuildPolygonToPointQuery(string tableName, List<string> columnNames, string typeColumn)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));
        foreach (var col in columnNames ?? Enumerable.Empty<string>())
            if (!IsValidColumnName(col))
                throw new ArgumentException($"Invalid column name: {col}");

        if (string.IsNullOrWhiteSpace(tableName) || (columnNames?.Count ?? 0) == 0)
        {
            throw new ArgumentException("Invalid table name or column names.");
        }

        char quote = '"';
        var columnNamesWithQuotes = (columnNames ?? Enumerable.Empty<string>()).Select(x => $"{quote}{x}{quote}");

        string columns = string.Join(", ", columnNamesWithQuotes);

        // Handle nullable typeColumn - only include it if it's not null or empty
        string typeColumnSelect = string.IsNullOrWhiteSpace(typeColumn) 
            ? "" 
            : $", {quote}{typeColumn}{quote}";

        // Build the SQL query
        return $@"
            SELECT {columns}{typeColumnSelect},
            ST_AsText(ST_Centroid(geom)) as geom
            FROM public.{quote}{tableName}{quote} 
            WHERE ST_Within(
               ST_Centroid(geom),
               ST_SetSRID(ST_GeomFromText(@p0), 3765)
            )";
    }

    public string BuildTypedQuery(string tableName, List<string> columnNames, string typeColumn)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));
        foreach (var col in columnNames ?? Enumerable.Empty<string>())
            if (!IsValidColumnName(col))
                throw new ArgumentException($"Invalid column name: {col}");

        if (string.IsNullOrWhiteSpace(tableName) || (columnNames?.Count ?? 0) == 0)
        {
            throw new ArgumentException("Invalid table name or column names.");
        }

        char quote = '"';
        var columnNamesWithQuotes = (columnNames ?? Enumerable.Empty<string>()).Select(x => $"{quote}{x}{quote}");

        string columns = string.Join(", ", columnNamesWithQuotes);

        // Handle nullable typeColumn - only include it if it's not null or empty
        string typeColumnSelect = string.IsNullOrWhiteSpace(typeColumn) 
            ? "" 
            : $", {quote}{typeColumn}{quote}";

        // Build the SQL query
        return $@"
            SELECT {columns}{typeColumnSelect},
            ST_AsText(geom) as geom
            FROM public.{quote}{tableName}{quote} 
            WHERE {SpatialPredicate("ST_Within", tableName)}";
    }

    public string BuildPolygonQuery(string tableName, List<string> columnNames, string typeColumn)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));
        foreach (var col in columnNames ?? Enumerable.Empty<string>())
            if (!IsValidColumnName(col))
                throw new ArgumentException($"Invalid column name: {col}");

        if (string.IsNullOrWhiteSpace(tableName) || (columnNames?.Count ?? 0) == 0)
        {
            throw new ArgumentException("Invalid table name or column names.");
        }

        char quote = '"';
        var columnNamesWithQuotes = (columnNames ?? Enumerable.Empty<string>()).Select(x => $"{quote}{x}{quote}");

        string columns = string.Join(", ", columnNamesWithQuotes);

        // Handle nullable typeColumn - only include it if it's not null or empty
        string typeColumnSelect = string.IsNullOrWhiteSpace(typeColumn) 
            ? "" 
            : $", {quote}{typeColumn}{quote}";

        // Build the SQL query for polygons - using ST_Intersects for polygon-to-polygon queries
        // Note: Including id column for proper identification
        return $@"
            SELECT id, {columns}{typeColumnSelect},
            ST_AsText(geom) as geom
            FROM public.{quote}{tableName}{quote} 
            WHERE {SpatialPredicate("ST_Intersects", tableName)}";
    }

    static bool IsValidTableName(string tableName)
    {
        // Allow letters, digits, and underscores — covers all real table names (e.g. Koristenje_povrsina, POI_point).
        // Rejects spaces, quotes, semicolons, dashes and any other character that could be used for SQL injection.
        return !string.IsNullOrWhiteSpace(tableName) && tableName.All(c => char.IsLetterOrDigit(c) || c == '_');
    }

    static bool IsValidColumnName(string columnName)
    {
        // Add your logic to validate column names to prevent SQL injection
        return !string.IsNullOrWhiteSpace(columnName) && columnName.All(c => char.IsLetterOrDigit(c) || c == '_');
    }

    public async Task<string> GetPolygonWkt(CoordinateModel coordinate, string costing, int time)
    {
        // Route through IIsochroneService so we use the EXACT same Valhalla
        // request as the public /api/contours/ endpoint. Previously this
        // method made its own one-shot Valhalla call (`times = [15]`) while
        // the contours endpoint asked for [5,10,15,30] — Valhalla's polygon
        // generalization differs slightly when asked for one vs many
        // contours, which produced two different "15-min" polygons and
        // explained the mismatch (765 POIs in get-points vs ~225 inside the
        // 15-min isochrone shown in the accessibility table).
        List<IsochroneContourPolygon> contours;
        if (string.Equals(costing, "pedestrian", StringComparison.OrdinalIgnoreCase))
        {
            contours = await _isochroneService.GetPedestrianIsochroneContours(coordinate);
        }
        else if (string.Equals(costing, "auto", StringComparison.OrdinalIgnoreCase))
        {
            contours = await _isochroneService.GetCarIsochroneContours(coordinate);
        }
        else
        {
            // Unsupported mode — fall back to the legacy single-shot path so we
            // keep the same external contract for anything not yet covered.
            var times = new List<double> { time };
            var isochrone = await _routingClient.IsochroneAsync(coordinate, costing, times);
            var feature = isochrone?.Features?.FirstOrDefault()
                ?? throw new InvalidOperationException("No isochrone features returned by routing service.");
            var fallbackRing = IsochroneGeometryParser.ToLinearRing(feature.Geometry);
            var fallbackPolygon = new Polygon(fallbackRing);
            var fallbackHtrs96 = TransformService.TransformWgs84ToHTRS96(fallbackPolygon);
            return new WKTWriter().Write(fallbackHtrs96);
        }

        var matching = contours.FirstOrDefault(c => c.Minutes == time);
        if (matching == null)
        {
            // Defensive: if the requested cutoff isn't in the standard set
            // (5/10/15/30 ped, 5/10/15 auto), surface a clear error rather
            // than silently picking the wrong contour.
            var available = string.Join(", ", contours.Select(c => c.Minutes));
            throw new InvalidOperationException(
                $"No {time}-min {costing} isochrone available; got contours: [{available}].");
        }

        var htrs96Polygon = TransformService.TransformWgs84ToHTRS96(matching.Geometry);
        return new WKTWriter().Write(htrs96Polygon);
    }

    public async Task<List<PointGenericConfigModel>> GetWithingPolygon(string polygonWkt, string query)
    {
        return await _genericPointWithConfigRepository.GetWithinPolygon(query, polygonWkt);
    }

    public async Task<List<PointGenericConfigTypedModel>> GetTypedWithinPolygon(string polygonWkt, string query, string typeField)
    {
        return await _genericPointWithConfigRepository.GetTypedWithinPolygon(query, polygonWkt, typeField);
    }

    public async Task<List<PolygonGenericConfigTypedModel>> GetTypedPolygonsWithinPolygon(string polygonWkt, string query, string typeField)
    {
        return await _genericPointWithConfigRepository.GetTypedPolygonsWithinPolygon(query, polygonWkt, typeField);
    }

    public string BuildGroupedQuery(string tableName, List<string> columnNames)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));
        foreach (var col in columnNames ?? Enumerable.Empty<string>())
            if (!IsValidColumnName(col))
                throw new ArgumentException($"Invalid column name: {col}");

        if (string.IsNullOrWhiteSpace(tableName) || (columnNames?.Count ?? 0) == 0)
        {
            throw new ArgumentException("Invalid table name or column names.");
        }

        char quote = '"';
        var columnNamesWithQuotes = (columnNames ?? Enumerable.Empty<string>()).Select(x => $"{quote}{x}{quote}");

        string columns = string.Join(", ", columnNamesWithQuotes);

        // Build the SQL query with GROUP BY fclass
        return $@"
            SELECT {columns}, 
            fclass as type,
            ST_AsText(geom) as geom
            FROM public.{quote}{tableName}{quote} 
            WHERE {SpatialPredicate("ST_Within", tableName)}
            AND fclass IS NOT NULL";
    }

    public async Task<List<PointGenericGroupedModel>> GetGroupedWithinPolygon(string polygonWkt, string query)
    {
        return await _genericPointWithConfigRepository.GetGroupedWithinPolygon(query, polygonWkt);
    }

    /// <summary>
    /// All physical table names in the public schema. Case-sensitive on purpose:
    /// queries quote the configured table name, so the Configuration value must
    /// match the database name exactly.
    /// </summary>
    public async Task<HashSet<string>> GetExistingTableNames()
    {
        var rows = await _genericPointWithConfigRepository.GetRawData(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'");
        return rows
            .OfType<Dictionary<string, object?>>()
            .Select(r => r.Values.FirstOrDefault()?.ToString())
            .Where(n => !string.IsNullOrEmpty(n))
            .Select(n => n!)
            .ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>Column names of a public-schema table. Table name is validated against the identifier whitelist.</summary>
    public async Task<HashSet<string>> GetTableColumns(string tableName)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));

        var rows = await _genericPointWithConfigRepository.GetRawData($@"
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
            AND table_name = '{tableName}'");
        return rows
            .OfType<Dictionary<string, object?>>()
            .Select(r => r.Values.FirstOrDefault()?.ToString())
            .Where(n => !string.IsNullOrEmpty(n))
            .Select(n => n!)
            .ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>
    /// Stupac po kojem se strani POI tablica — OTKRIVEN iz kataloga, ne pogođen.
    /// </summary>
    /// <remarks>
    /// `GetPoiData` je stranicu dosad slagao s doslovnim <c>ORDER BY id</c>.
    /// Tablice koje su u bazu ušle kroz ogr2ogr nemaju <c>id</c> nego
    /// <c>id_0</c> — među njima i <c>POI_fresh</c>, glavni izvor POI-a — pa je
    /// vizualizator za tu tablicu vraćao 500 uz
    /// <c>42703: column "id" does not exist</c>. Sloj s podacima izgledao je
    /// kao sloj bez podataka.
    ///
    /// Ime stupca je PODATAK, ne konstanta: drugi grad i drugi uvoz donose
    /// treće ime. Zato primarni ključ iz kataloga, a ne popis imena u kodu.
    ///
    /// Bez primarnog ključa se vraća <c>ctid</c> — fizički redoslijed, postoji
    /// uvijek. Za listanje u pregledniku je dovoljan; nije stabilan preko
    /// VACUUM-a, pa se stranica smije preklopiti ako netko usred listanja piše
    /// u tablicu. Prazan popis je i dalje bolji od 500.
    /// </remarks>
    private async Task<string> ResolveOrderColumn(string tableName)
    {
        var pk = await ResolvePrimaryKeyColumn(tableName);
        if (pk != null) return pk;

        Log.Warning(
            "POI tablica {TableName} nema primarni ključ — stranica se slaže po ctid-u, koji nije stabilan preko VACUUM-a",
            tableName);
        return "ctid";
    }

    /// <summary>
    /// Naziv stupca primarnog ključa, već citiran za ugradnju u upit, ili
    /// <c>null</c> kad tablica nema primarni ključ.
    /// </summary>
    /// <remarks>
    /// Isti razlog kao <see cref="ResolveOrderColumn"/>: <c>UPDATE</c> i
    /// <c>DELETE</c> nad POI redom također su pisali doslovni
    /// <c>WHERE id = @id</c> i nad <c>POI_fresh</c> padali istim
    /// <c>42703</c>. Razlika je što ondje <c>ctid</c> nije zamjena — vanjski
    /// <c>id</c> koji je klijent poslao odnosi se na ključ, ne na fizičko
    /// mjesto retka.
    /// </remarks>
    private async Task<string?> ResolvePrimaryKeyColumn(string tableName)
    {
        // tableName je već prošao IsValidTableName kod pozivatelja, ali ovdje
        // ide kao PARAMETAR — `to_regclass` vraća NULL za nepostojeću tablicu
        // umjesto da upit pukne.
        const string pkQuery = @"
            SELECT a.attname AS column_name
            FROM pg_index i
            JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
            WHERE i.indrelid = to_regclass('public.' || quote_ident(@tableName))
              AND i.indisprimary
            ORDER BY a.attnum
            LIMIT 1";

        try
        {
            var row = await _genericPointWithConfigRepository.ExecuteRawQueryWithResult(
                pkQuery, new Dictionary<string, object?> { ["tableName"] = tableName });

            var column = (row as Dictionary<string, object?>)?.Values.FirstOrDefault()?.ToString();
            if (!string.IsNullOrWhiteSpace(column))
            {
                return $"\"{column.Replace("\"", "\"\"")}\"";
            }
        }
        catch (Exception ex)
        {
            Log.Warning(ex, "Nije uspjelo čitanje primarnog ključa za {TableName}", tableName);
        }

        return null;
    }

    /// <summary>
    /// Stupci tablice koji drže tekst — kandidati za pretragu.
    /// </summary>
    private async Task<List<string>> GetTextColumns(string tableName)
    {
        var rows = await _genericPointWithConfigRepository.GetRawData(
            @"SELECT column_name
              FROM information_schema.columns
              WHERE table_schema = 'public'
                AND table_name = @tableName
                AND data_type IN ('text', 'character varying', 'character')
              ORDER BY ordinal_position",
            new Dictionary<string, object?> { ["tableName"] = tableName });

        return rows
            .OfType<Dictionary<string, object?>>()
            .Select(r => r.Values.FirstOrDefault()?.ToString())
            .Where(n => !string.IsNullOrEmpty(n))
            .Select(n => n!)
            .ToList();
    }

    private static string Quote(string column) => $"\"{column.Replace("\"", "\"\"")}\"";

    /// <summary>
    /// WHERE za POI vizualizator — sastavljen PREMA STVARNIM STUPCIMA tablice.
    /// </summary>
    /// <remarks>
    /// Filtar je dosad živio SAMO u pregledniku, nad već dohvaćenom stranicom.
    /// Stranica je 2000 redaka, a <c>POI_fresh</c> ih ima stotine tisuća — pa
    /// je filtriranje po <c>fclass = university</c> nalazilo samo one
    /// sveučilišta koja su slučajno pala na tu stranicu, dakle najčešće
    /// nijedno. Korisniku to izgleda kao filtar koji ne radi, i bio je u pravu.
    ///
    /// Imena stupaca NE pogađaju se: tablica koja nema <c>fclass</c> ne dobiva
    /// taj uvjet, a pretraga ide samo po tekstualnim stupcima koje tablica
    /// doista ima. Vrijednosti idu kao PARAMETRI — dolaze iz korisnikova unosa.
    /// </remarks>
    private async Task<(string Where, Dictionary<string, object?> Parameters)> BuildPoiFilter(
        string tableName, string? fclass, string? search, bool? validated)
    {
        var clauses = new List<string>();
        var parameters = new Dictionary<string, object?>();
        var columns = await GetTableColumns(tableName);

        if (!string.IsNullOrWhiteSpace(fclass))
        {
            // Prvi stupac vrste koji tablica doista ima.
            var typeColumn = new[] { "fclass", "class", "type" }.FirstOrDefault(columns.Contains);
            if (typeColumn != null)
            {
                clauses.Add($"{Quote(typeColumn)} ILIKE @fclass");
                parameters["fclass"] = $"%{fclass.Trim()}%";
            }
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var textColumns = (await GetTextColumns(tableName))
                // Geometrija u tekstualnom obliku nije sadržaj: pretraga „POINT"
                // inače pogodi svaki redak u tablici.
                .Where(c => !c.Equals("geom", StringComparison.OrdinalIgnoreCase)
                         && !c.Equals("geom_wkt", StringComparison.OrdinalIgnoreCase))
                .ToList();

            if (textColumns.Count > 0)
            {
                var ors = textColumns.Select(c => $"{Quote(c)} ILIKE @search");
                clauses.Add($"({string.Join(" OR ", ors)})");
                parameters["search"] = $"%{search.Trim()}%";
            }
        }

        if (validated.HasValue && columns.Contains("validated"))
        {
            clauses.Add("\"validated\" IS NOT DISTINCT FROM @validated");
            parameters["validated"] = validated.Value;
        }

        return (clauses.Count == 0 ? "" : "WHERE " + string.Join(" AND ", clauses), parameters);
    }

    /// <summary>Koliko redaka odgovara filtru — za stvarnu, a ne pogođenu paginaciju.</summary>
    public async Task<int> CountPoiData(
        string tableName, string? fclass = null, string? search = null, bool? validated = null)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));

        var (where, parameters) = await BuildPoiFilter(tableName, fclass, search, validated);

        var rows = await _genericPointWithConfigRepository.GetRawData(
            $@"SELECT COUNT(*) AS total FROM public.""{tableName}"" {where}", parameters);

        var value = rows.OfType<Dictionary<string, object?>>().FirstOrDefault()?.Values.FirstOrDefault();
        return value == null ? 0 : Convert.ToInt32(value);
    }

    // POI Data Management Methods
    public async Task<List<object>> GetPoiData(
        string tableName, int limit = 100, int offset = 0,
        string? fclass = null, string? search = null, bool? validated = null)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));

        Log.Information("Getting POI data for table {TableName} with limit {Limit} and offset {Offset}", tableName, limit, offset);

        try
        {
            // First check if the table exists (parameterized to prevent SQL injection)
            var tableExistsQuery = @"
                SELECT EXISTS (
                    SELECT FROM information_schema.tables
                    WHERE table_schema = 'public'
                    AND table_name = @tableName
                )";

            Log.Debug("Checking if table {TableName} exists", tableName);
            var tableExists = await _genericPointWithConfigRepository.ExecuteRawQueryWithResult(tableExistsQuery, new Dictionary<string, object?> { ["tableName"] = tableName });

            if (tableExists == null || !Convert.ToBoolean(((Dictionary<string, object?>)tableExists).Values.FirstOrDefault()))
            {
                Log.Warning("Table {TableName} does not exist in the database", tableName);
                throw new ArgumentException($"Table '{tableName}' does not exist in the database.");
            }

            Log.Debug("Table {TableName} exists, proceeding with data retrieval", tableName);

            // Build a basic query to get POI data - let transformation service handle coordinates.
            // Redoslijed NE smije biti zakucan na "id": v. ResolveOrderColumn.
            var orderColumn = await ResolveOrderColumn(tableName);

            // Filtar se primjenjuje u BAZI, ne nad dohvacenom stranicom - v. BuildPoiFilter.
            var (where, parameters) = await BuildPoiFilter(tableName, fclass, search, validated);

            var query = $@"
                SELECT *,
                       ST_AsText(geom) as geom_wkt,
                       ST_GeometryType(geom) as geometry_type
                FROM public.""{tableName}""
                {where}
                ORDER BY {orderColumn}
                LIMIT {limit} OFFSET {offset}";

            Log.Debug("Executing query: {Query}", query);
            var rawData = await _genericPointWithConfigRepository.GetRawData(query, parameters);
            Log.Information("Retrieved {RecordCount} raw records from table {TableName}", rawData.Count, tableName);

            // Process and validate coordinates
            var processedData = ProcessPoiData(rawData);
            Log.Information("Processed {ProcessedCount} records for table {TableName}", processedData.Count, tableName);

            return processedData;
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error retrieving POI data from table {TableName}: {Message}", tableName, ex.Message);
            throw new Exception($"Error retrieving POI data from table '{tableName}': {ex.Message}", ex);
        }
    }

    public async Task<List<object>> GetPoiDataWithinPolygon(string tableName, string polygonWkt)
    {
        var query = $@"
            SELECT *, 
                   ST_AsText(geom) as geom_wkt,
                   ST_GeometryType(geom) as geometry_type
            FROM public.""{tableName}""
            WHERE {SpatialPredicate("ST_Within", tableName)}";

        var rawData = await _genericPointWithConfigRepository.GetRawDataWithinPolygon(query, polygonWkt);

        // Process and validate coordinates
        return ProcessPoiData(rawData);
    }

    public async Task<bool> DeletePoiRecord(string tableName, int id)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));

        var keyColumn = await ResolvePrimaryKeyColumn(tableName)
            ?? throw new ArgumentException(
                $"Tablica '{tableName}' nema primarni ključ, pa se pojedini redak ne može brisati po id-u.");

        var query = $@"DELETE FROM public.""{tableName}"" WHERE {keyColumn} = @id";
        return await _genericPointWithConfigRepository.ExecuteRawQuery(query, new { id });
    }

    public async Task<object?> UpdatePoiRecord(string tableName, int id, Dictionary<string, object> recordData)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));

        try
        {
            Log.Information("UpdatePoiRecord called with tableName: {TableName}, id: {Id}, recordData keys: {Keys}",
                tableName, id, string.Join(", ", recordData.Keys));
            Log.Debug("Record data types: {DataTypes}",
                string.Join(", ", recordData.Select(kvp => $"{kvp.Key}:{kvp.Value?.GetType().Name ?? "null"}")));

            // First check if the table exists (parameterized to prevent SQL injection)
            var tableExistsQuery = @"
                SELECT EXISTS (
                    SELECT FROM information_schema.tables
                    WHERE table_schema = 'public'
                    AND table_name = @tableName
                )";

            var tableExists = await _genericPointWithConfigRepository.ExecuteRawQueryWithResult(tableExistsQuery, new Dictionary<string, object?> { ["tableName"] = tableName });

            if (tableExists == null || !Convert.ToBoolean(((Dictionary<string, object?>)tableExists).Values.FirstOrDefault()))
            {
                throw new ArgumentException($"Table '{tableName}' does not exist in the database.");
            }

            // Check which columns exist in the table — tableName already validated by IsValidTableName above
            var columnNames = await GetTableColumns(tableName);

            Log.Information("Available columns in table {TableName}: {Columns}", tableName, string.Join(", ", columnNames));
            Log.Information("Received data keys: {Keys}", string.Join(", ", recordData.Keys));

            // Filter recordData to only include existing columns and convert JsonElement to simple types
            var filteredData = new Dictionary<string, object?>();
            bool isUpdatingValidated = false;

            foreach (var kvp in recordData)
            {
                if (kvp.Key == "id" || kvp.Key == "id_0" || kvp.Key == "geom" || !columnNames.Contains(kvp.Key))
                {
                    continue;
                }

                // Check if we're updating the validated field
                if (kvp.Key == "validated")
                {
                    isUpdatingValidated = true;
                }

                // Convert JsonElement to appropriate simple type
                object? convertedValue = null;
                if (kvp.Value == null)
                {
                    convertedValue = null;
                }
                else if (kvp.Value is System.Text.Json.JsonElement jsonElement)
                {
                    switch (jsonElement.ValueKind)
                    {
                        case System.Text.Json.JsonValueKind.String:
                            convertedValue = jsonElement.GetString();
                            break;
                        case System.Text.Json.JsonValueKind.Number:
                            if (jsonElement.TryGetInt32(out int intVal))
                                convertedValue = intVal;
                            else if (jsonElement.TryGetDouble(out double doubleVal))
                                convertedValue = doubleVal;
                            break;
                        case System.Text.Json.JsonValueKind.True:
                            convertedValue = true;
                            break;
                        case System.Text.Json.JsonValueKind.False:
                            convertedValue = false;
                            break;
                        case System.Text.Json.JsonValueKind.Null:
                            convertedValue = null;
                            break;
                        default:
                            Log.Warning("Skipping complex JsonElement for field {Field}: {ValueKind}", kvp.Key, jsonElement.ValueKind);
                            continue;
                    }
                }
                else if (kvp.Value is string || kvp.Value is int || kvp.Value is long ||
                         kvp.Value is double || kvp.Value is float || kvp.Value is decimal ||
                         kvp.Value is bool)
                {
                    convertedValue = kvp.Value;
                }
                else
                {
                    Log.Warning("Skipping complex field {Field} with type {Type}", kvp.Key, kvp.Value.GetType().Name);
                    continue;
                }

                filteredData[kvp.Key] = convertedValue;
            }

            // If we're updating the validated field and the validatedAt column exists, set the timestamp
            if (isUpdatingValidated && columnNames.Contains("validatedAt"))
            {
                filteredData["validatedAt"] = DateTime.UtcNow;
                Log.Information("Setting validatedAt timestamp to {Timestamp}", DateTime.UtcNow);
            }

            if (!filteredData.Any())
            {
                throw new ArgumentException("No valid fields to update. The requested fields may not exist in the table.");
            }

            Log.Information("Filtered data for update: {FilteredData}",
                string.Join(", ", filteredData.Select(kvp => $"{kvp.Key}:{kvp.Value}")));
            Log.Information("Converted data types: {DataTypes}",
                string.Join(", ", filteredData.Select(kvp => $"{kvp.Key}:{kvp.Value?.GetType().Name ?? "null"}")));

            // Build dynamic UPDATE query
            var setClauses = filteredData.Select(kvp => $@"""{kvp.Key}"" = @{kvp.Key}").ToList();

            var keyColumn = await ResolvePrimaryKeyColumn(tableName)
                ?? throw new ArgumentException(
                    $"Tablica '{tableName}' nema primarni ključ, pa se pojedini redak ne može mijenjati po id-u.");

            var query = $@"
                UPDATE public.""{tableName}""
                SET {string.Join(", ", setClauses)}
                WHERE {keyColumn} = @id
                RETURNING *,
                       ST_AsText(geom) as geom_wkt,
                       ST_GeometryType(geom) as geometry_type";

            var parameters = new Dictionary<string, object?>(filteredData) { ["id"] = id };

            Log.Information("Executing UPDATE query: {Query}", query);
            Log.Debug("Parameters: {Parameters}",
                string.Join(", ", parameters.Select(kvp => $"{kvp.Key}:{kvp.Value}")));

            return await _genericPointWithConfigRepository.ExecuteRawQueryWithResult(query, parameters);
        }
        catch (Exception ex)
        {
            throw new Exception($"Error updating POI record in table '{tableName}': {ex.Message}", ex);
        }
    }

    /// <summary>
    /// Process and validate POI data coordinates using transformation service
    /// </summary>
    private List<object> ProcessPoiData(List<object> rawData)
    {
        Log.Debug("Processing {RecordCount} raw POI records", rawData.Count);
        var processedData = new List<object>();
        var transformationErrors = 0;
        var successfulTransformations = 0;
        var wktReader = new WKTReader();

        foreach (var record in rawData)
        {
            if (record is Dictionary<string, object?> dict)
            {
                var recordId = dict.GetValueOrDefault("id", "unknown");
                var processedRecord = new Dictionary<string, object?>(dict);

                // Extract geometry and transform coordinates using transformation service
                if (dict.ContainsKey("geom_wkt") && dict.ContainsKey("geometry_type"))
                {
                    try
                    {
                        var geometryWkt = dict["geom_wkt"]?.ToString();

                        Log.Debug("Processing record {RecordId} with geometry type {GeometryType}", recordId, dict.GetValueOrDefault("geometry_type", "unknown"));

                        // Validate WKT before parsing
                        if (string.IsNullOrEmpty(geometryWkt) || geometryWkt == "NULL")
                        {
                            Log.Warning("Record {RecordId} has empty or null geometry WKT", recordId);
                            throw new ArgumentException("Empty or null geometry WKT");
                        }

                        var geometry = wktReader.Read(geometryWkt);
                        var geometryType = dict["geometry_type"]?.ToString();

                        // Validate geometry
                        if (geometry == null || geometry.IsEmpty)
                        {
                            Log.Warning("Record {RecordId} has empty or null geometry", recordId);
                            throw new ArgumentException("Empty or null geometry");
                        }

                        // Transform coordinates based on geometry type
                        double? longitude = null;
                        double? latitude = null;
                        bool hasValidCoordinates = false;

                        Log.Debug("Transforming coordinates for record {RecordId} with geometry type {GeometryType}", recordId, geometryType);

                        switch (geometryType)
                        {
                            case "ST_Point":
                                var point = geometry as Point;
                                if (point != null)
                                {
                                    Log.Debug("Transforming point for record {RecordId}: X={X}, Y={Y}", recordId, point.X, point.Y);
                                    // Transform from HTRS96 to WGS84
                                    var transformedPoint = TransformService.TransformHTRS96ToWgs84(point);
                                    longitude = Math.Round(transformedPoint.X, 6);
                                    latitude = Math.Round(transformedPoint.Y, 6);
                                    hasValidCoordinates = longitude.HasValue && latitude.HasValue && IsValidCoordinate(longitude.Value, latitude.Value);

                                    Log.Debug("Transformed point for record {RecordId}: Longitude={Longitude}, Latitude={Latitude}, Valid={Valid}",
                                        recordId, longitude, latitude, hasValidCoordinates);
                                }
                                break;

                            case "ST_Polygon":
                                var polygon = geometry as Polygon;
                                if (polygon != null)
                                {
                                    // Transform from HTRS96 to WGS84
                                    var transformedPolygon = TransformService.TransformHTRS96ToWgs84(polygon);
                                    var centroid = transformedPolygon.Centroid;
                                    longitude = Math.Round(centroid.X, 6);
                                    latitude = Math.Round(centroid.Y, 6);
                                    hasValidCoordinates = longitude.HasValue && latitude.HasValue && IsValidCoordinate(longitude.Value, latitude.Value);
                                }
                                break;

                            case "ST_MultiPolygon":
                                var multiPolygon = geometry as MultiPolygon;
                                if (multiPolygon != null)
                                {
                                    // Transform from HTRS96 to WGS84
                                    var transformedMultiPolygon = TransformService.TransformHTRS96ToWgs84(multiPolygon);
                                    var centroid = transformedMultiPolygon.Centroid;
                                    longitude = Math.Round(centroid.X, 6);
                                    latitude = Math.Round(centroid.Y, 6);
                                    hasValidCoordinates = longitude.HasValue && latitude.HasValue && IsValidCoordinate(longitude.Value, latitude.Value);
                                }
                                break;

                            default:
                                // Unsupported geometry type
                                hasValidCoordinates = false;
                                break;
                        }

                        // Add transformed coordinates to the record
                        processedRecord["longitude"] = longitude;
                        processedRecord["latitude"] = latitude;
                        processedRecord["has_valid_coordinates"] = hasValidCoordinates;
                        processedRecord["coordinate_status"] = hasValidCoordinates ? "valid" : "invalid_geometry";

                        if (hasValidCoordinates)
                        {
                            successfulTransformations++;
                        }
                    }
                    catch (Exception ex)
                    {
                        // Transformation failed - log the specific error
                        transformationErrors++;
                        Log.Error(ex, "Transformation error for record {RecordId}: {Message}", recordId, ex.Message);

                        processedRecord["longitude"] = (double?)null;
                        processedRecord["latitude"] = (double?)null;
                        processedRecord["has_valid_coordinates"] = false;
                        processedRecord["coordinate_status"] = $"transformation_error: {ex.Message}";
                    }
                }
                else
                {
                    // No geometry data
                    processedRecord["longitude"] = (double?)null;
                    processedRecord["latitude"] = (double?)null;
                    processedRecord["has_valid_coordinates"] = false;
                    processedRecord["coordinate_status"] = "no_geometry";
                }

                processedData.Add(processedRecord);
            }
            else
            {
                processedData.Add(record);
            }
        }

        Log.Information("POI data processing completed: {TotalRecords} total, {SuccessfulTransformations} successful, {TransformationErrors} errors",
            processedData.Count, successfulTransformations, transformationErrors);

        return processedData;
    }

    /// <summary>
    /// Validate if coordinates are within valid ranges
    /// </summary>
    private bool IsValidCoordinate(double longitude, double latitude)
    {
        // Basic WGS84 bounds
        if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90)
        {
            return false;
        }

        // Croatia-specific bounds (approximate)
        // Longitude: 13.5° to 19.5° E
        // Latitude: 42.4° to 46.6° N
        if (longitude < 13.5 || longitude > 19.5 || latitude < 42.4 || latitude > 46.6)
        {
            return false;
        }

        return true;
    }

    public async Task<List<string>> GetAvailableTables()
    {
        try
        {
            var query = @"
                SELECT table_name 
                FROM information_schema.tables 
                WHERE table_schema = 'public' 
                AND table_type = 'BASE TABLE'
                ORDER BY table_name";

            var rawData = await _genericPointWithConfigRepository.GetRawData(query);

            var tables = new List<string>();
            foreach (var record in rawData)
            {
                if (record is Dictionary<string, object?> dict && dict.ContainsKey("table_name"))
                {
                    var tableName = dict["table_name"]?.ToString();
                    if (!string.IsNullOrEmpty(tableName))
                    {
                        tables.Add(tableName);
                    }
                }
            }

            return tables;
        }
        catch (Exception ex)
        {
            throw new Exception($"Error retrieving available tables: {ex.Message}", ex);
        }
    }

    public async Task<List<object>> GetRawData(string query)
    {
        return await _genericPointWithConfigRepository.GetRawData(query);
    }

    public async Task<bool> ExecuteRawQuery(string query)
    {
        return await _genericPointWithConfigRepository.ExecuteRawQuery(query, new Dictionary<string, object>());
    }

    public async Task<List<Icons>> GetAllIcons()
    {
        return await _configurationRepository.GetAllIcons();
    }

    public async Task<List<Categories>> GetAllCategories()
    {
        return await _configurationRepository.GetAllCategories();
    }

    // Icon CRUD
    public async Task<Icons> CreateIcon(Icons icon)
    {
        return await _configurationRepository.AddIcon(icon);
    }

    public async Task<Icons?> UpdateIcon(int id, Icons icon)
    {
        return await _configurationRepository.UpdateIcon(id, icon);
    }

    public async Task<bool> DeleteIcon(int id)
    {
        return await _configurationRepository.DeleteIcon(id);
    }

    // Category CRUD
    public async Task<Categories> CreateCategory(Categories category)
    {
        return await _configurationRepository.AddCategory(category);
    }

    public async Task<Categories?> UpdateCategory(int id, Categories category)
    {
        return await _configurationRepository.UpdateCategory(id, category);
    }

    public async Task<bool> DeleteCategory(int id)
    {
        return await _configurationRepository.DeleteCategory(id);
    }

    /// <summary>
    /// Build query with TypeColumn filtering logic
    /// If TypeColumn is not null, filter by TypeValues from the specified column
    /// If TypeColumn is null, take everything
    /// </summary>
    public string BuildTypedQueryWithFiltering(string tableName, List<string> columnNames, string typeColumn, List<string> typeValues)
    {
        if (!IsValidTableName(tableName))
            throw new ArgumentException($"Invalid table name: {tableName}", nameof(tableName));
        foreach (var col in columnNames ?? Enumerable.Empty<string>())
            if (!IsValidColumnName(col))
                throw new ArgumentException($"Invalid column name: {col}");

        if (string.IsNullOrWhiteSpace(tableName) || (columnNames?.Count ?? 0) == 0)
        {
            throw new ArgumentException("Invalid table name or column names.");
        }

        char quote = '"';
        var columnNamesWithQuotes = (columnNames ?? Enumerable.Empty<string>()).Select(x => $"{quote}{x}{quote}");

        string columns = string.Join(", ", columnNamesWithQuotes);

        // Handle nullable typeColumn - only include it if it's not null or empty
        string typeColumnSelect = string.IsNullOrWhiteSpace(typeColumn) 
            ? "" 
            : $", {quote}{typeColumn}{quote}";

        // Build WHERE clause for TypeColumn filtering
        string typeFilter = "";
        if (!string.IsNullOrWhiteSpace(typeColumn) && typeValues != null && typeValues.Count > 0)
        {
            // Create IN clause for type values
            var quotedTypeValues = typeValues.Select(v => $"'{v.Replace("'", "''")}'");
            typeFilter = $" AND {quote}{typeColumn}{quote} IN ({string.Join(", ", quotedTypeValues)})";
        }

        // Build the SQL query
        return $@"
            SELECT {columns}{typeColumnSelect},
            ST_AsText(geom) as geom
            FROM public.{quote}{tableName}{quote} 
            WHERE {SpatialPredicate("ST_Within", tableName)}{typeFilter}";
    }
}
