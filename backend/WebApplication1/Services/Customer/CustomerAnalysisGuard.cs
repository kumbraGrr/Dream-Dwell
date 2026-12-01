namespace DreamDwell.Services.Customer;

/// <summary>
/// Čista pravila propusnice — bez baze, bez HTTP-a, da se mogu testirati.
///
/// Odluke o tome vrijedi li propusnica su ono što stvarno štiti plaćeni
/// proizvod. Kad bi živjele unutar filtera, testirale bi se samo pokretanjem
/// cijele aplikacije, pa se u praksi ne bi testirale.
/// </summary>
public static class CustomerAnalysisGuard
{
    private const double EarthRadiusKm = 6371.0088;

    /// <summary>
    /// Udaljenost dviju točaka u kilometrima (haversine).
    ///
    /// Ravninska aproksimacija bi na 2 km bila dovoljna, ali haversine je
    /// jednako kratak i ne treba mu napomena o tome gdje prestaje vrijediti.
    /// </summary>
    public static double DistanceKm(double lat1, double lon1, double lat2, double lon2)
    {
        const double toRad = Math.PI / 180.0;
        var dLat = (lat2 - lat1) * toRad;
        var dLon = (lon2 - lon1) * toRad;
        var a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2)
                + Math.Cos(lat1 * toRad) * Math.Cos(lat2 * toRad)
                * Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
        return 2 * EarthRadiusKm * Math.Asin(Math.Min(1, Math.Sqrt(a)));
    }

    /// <summary>Je li propusnica istekla.</summary>
    public static bool IsExpired(DateTime requestedAtUtc, DateTime nowUtc, int ttlMinutes) =>
        nowUtc - requestedAtUtc > TimeSpan.FromMinutes(ttlMinutes);

    /// <summary>
    /// Pokriva li analiza tražene koordinate.
    ///
    /// Zahtjev BEZ koordinata prolazi, i to nije propust. Takvi endpointi
    /// (konfiguracija, razine cijena, katalozi) ne vraćaju ništa vezano uz
    /// jednu lokaciju, pa se njima ne može „pomesti" grad — a odbijanje bi
    /// srušilo pola izvještaja.
    /// </summary>
    public static bool CoversLocation(
        double? analysisLat, double? analysisLon,
        double? requestLat, double? requestLon,
        double maxDistanceKm)
    {
        if (requestLat == null || requestLon == null) return true;
        if (analysisLat == null || analysisLon == null) return true;

        return DistanceKm(analysisLat.Value, analysisLon.Value, requestLat.Value, requestLon.Value)
               <= maxDistanceKm;
    }

    /// <summary>Imena parametara pod kojima koordinate stvarno stižu.</summary>
    private static readonly string[] LatNames = { "lat", "latitude", "y", "originlat", "fromlat" };
    private static readonly string[] LonNames = { "lon", "lng", "long", "longitude", "x", "originlon", "fromlon" };

    /// <summary>
    /// Izvuci koordinate iz vezanih argumenata akcije.
    ///
    /// Gleda i same argumente (npr. <c>double lat</c>) i svojstva objekata iz
    /// tijela zahtjeva. Imena su namjerno popis, ne uzorak: `x`/`y` bi kao
    /// uzorak pokupili previše, a ovako je jasno što se hvata i lako se dopuni.
    /// </summary>
    public static (double? Lat, double? Lon) ExtractCoordinates(IDictionary<string, object?> args)
    {
        double? lat = null;
        double? lon = null;

        void Consider(string name, object? value)
        {
            if (value == null) return;
            var n = name.ToLowerInvariant();
            if (!TryToDouble(value, out var d)) return;
            if (lat == null && LatNames.Contains(n)) lat = d;
            else if (lon == null && LonNames.Contains(n)) lon = d;
        }

        foreach (var (key, value) in args)
        {
            if (value == null) continue;
            Consider(key, value);

            // Tijelo zahtjeva: pogledaj i svojstva prve razine.
            var type = value.GetType();
            if (type.IsPrimitive || value is string) continue;
            foreach (var prop in type.GetProperties())
            {
                if (!prop.CanRead) continue;
                object? pv;
                try { pv = prop.GetValue(value); }
                catch { continue; }
                Consider(prop.Name, pv);
            }
        }

        // Sama geografska širina bez dužine (ili obrnuto) nije lokacija.
        if (lat == null || lon == null) return (null, null);
        if (Math.Abs(lat.Value) > 90 || Math.Abs(lon.Value) > 180) return (null, null);
        return (lat, lon);
    }

    private static bool TryToDouble(object value, out double result)
    {
        switch (value)
        {
            case double d: result = d; return true;
            case float f: result = f; return true;
            case decimal m: result = (double)m; return true;
            case int i: result = i; return true;
            case long l: result = l; return true;
            case string s when double.TryParse(
                s, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var parsed):
                result = parsed; return true;
            default: result = 0; return false;
        }
    }
}
