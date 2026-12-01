using System.Globalization;
using Core.Geo;
using Core.Infrastructure.External.Geocoding;
using Core.Infrastructure.External.Interface;
using DreamDwell.Services;

namespace DreamDwell.Tests;

/// <summary>
/// Područje usluge BEZ baze. Prava odluka u produkciji ide po poligonima iz
/// "Admin_areas" (PostGIS, ne da se pokrenuti na SQLite); ovdje je pravokutnik,
/// jer testovi provjeravaju što pozivatelji RADE s odgovorom, ne geometriju.
/// </summary>
internal sealed class StubServiceArea : IServiceArea
{
    private readonly GeoBounds? _bounds;
    private readonly Func<double, double, bool> _inside;

    private StubServiceArea(bool restricted, string? label, GeoBounds? bounds, Func<double, double, bool> inside)
    {
        IsRestricted = restricted;
        Label = label;
        _bounds = bounds;
        _inside = inside;
    }

    /// <summary>Bez ograničenja — ponašanje prije uvođenja područja.</summary>
    public static StubServiceArea Unrestricted() => new(false, null, null, (_, _) => true);

    /// <summary>Ograničeno na pravokutnik.</summary>
    public static StubServiceArea Box(GeoBounds box, string label = "Testno područje") =>
        new(true, label, box, (lat, lon) =>
            lat >= box.South && lat <= box.North && lon >= box.West && lon <= box.East);

    /// <summary>Konfigurirano, ali poligona nema — kvar podataka.</summary>
    public static StubServiceArea Missing() => new(true, "Testno područje", null, (_, _) => false);

    public bool IsRestricted { get; }

    public string? Label { get; }

    public int ContainsCalls { get; private set; }

    public Task<GeoBounds?> GetBoundsAsync(CancellationToken ct = default) =>
        Task.FromResult(IsRestricted ? _bounds : null);

    public Task<IReadOnlyList<bool>> ContainsAsync(
        IReadOnlyList<(double Lat, double Lon)> points, CancellationToken ct = default)
    {
        ContainsCalls++;
        return Task.FromResult<IReadOnlyList<bool>>(points.Select(p => _inside(p.Lat, p.Lon)).ToList());
    }
}

/// <summary>
/// Geokoder koji bilježi KOJA je pretraga pozvana. Bitno je razlikovati staru
/// (<c>RawForwardGeocode</c>, dopisuje „, Zagreb, Croatia") od ograničene
/// (<c>RawForwardGeocodeBounded</c>) — upravo ta razlika je bila kvar.
/// </summary>
internal sealed class RecordingGeocoder : IGeoCodingClient
{
    public string ForwardResponse { get; set; } = "[]";
    public string BoundedResponse { get; set; } = "[]";
    public string ReverseResponse { get; set; } = "{}";

    public int ForwardCalls { get; private set; }
    public int BoundedCalls { get; private set; }
    public int ReverseCalls { get; private set; }
    public GeoBounds? LastBounds { get; private set; }
    public string? LastQuery { get; private set; }

    public Task<IEnumerable<ForwardGeocodeResult>?> ForwardGeocode(AddressModel address) =>
        throw new NotSupportedException();

    public Task<string> RawForwardGeocode(string query)
    {
        ForwardCalls++;
        LastQuery = query;
        return Task.FromResult(ForwardResponse);
    }

    public Task<string> RawForwardGeocodeBounded(string query, double west, double south, double east, double north)
    {
        BoundedCalls++;
        LastQuery = query;
        LastBounds = new GeoBounds(west, south, east, north);
        return Task.FromResult(BoundedResponse);
    }

    public Task<string> RawReverseGeocode(double lat, double lon)
    {
        ReverseCalls++;
        return Task.FromResult(ReverseResponse);
    }

    public Task<GeocodingLocationModel?> ReverseGeocode(CoordinateModel coordinate) =>
        throw new NotSupportedException();

    /// <summary>Nominatimov oblik: lat/lon kao STRING, display_name, address.</summary>
    public static string Hits(params (string Label, double Lat, double Lon)[] hits) =>
        "[" + string.Join(",", hits.Select(h =>
            "{\"lat\":\"" + h.Lat.ToString(CultureInfo.InvariantCulture) +
            "\",\"lon\":\"" + h.Lon.ToString(CultureInfo.InvariantCulture) +
            "\",\"display_name\":\"" + h.Label +
            "\",\"address\":{\"city\":\"Test\"}}")) + "]";
}
