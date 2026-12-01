using System.Globalization;
using System.Text.Json;
using Core.Infrastructure.External.Interface;

namespace DreamDwell.Services.Customer;

public enum AddressLookupStatus
{
    /// <summary>Barem jedan pogodak unutar područja.</summary>
    Found,

    /// <summary>Geokoder nije vratio ništa (ili nije odgovorio).</summary>
    NotFound,

    /// <summary>Geokoder JE našao adresu, ali izvan područja koje pokrivamo.</summary>
    OutsideArea,

    /// <summary>Područje je konfigurirano, a poligoni nisu dostupni — naš kvar, ne kupčev.</summary>
    AreaUnavailable,
}

/// <param name="Details">Nominatimov <c>address</c> objekt (lanac naselje → četvrt za tržišnu cijenu).</param>
public sealed record AddressHit(double Lat, double Lon, string? Display, JsonElement? Details);

/// <param name="Hits">Pogoci UNUTAR područja, redom kako ih geokoder rangira.</param>
/// <param name="OutsideHits">Pogoci izvan područja — samo za evidenciju „gdje nas traže".</param>
public sealed record AddressSearchResult(
    AddressLookupStatus Status,
    IReadOnlyList<AddressHit> Hits,
    IReadOnlyList<AddressHit> OutsideHits);

/// <summary>
/// JEDINO mjesto na kojem kupčeva stranica pretvara tekst u točku.
///
/// ZAŠTO POSTOJI
/// ─────────────
/// Prijedlozi (<c>/customer/suggest</c>), analiza (<c>/customer/analysis</c>) i
/// odredište putovanja (<c>/customer/commute</c>) geokodirali su svaki za sebe.
/// Kupac je dobio prijedlog, kliknuo „Analiziraj" i pročitao „Adresu nismo
/// pronašli": prijedlog je stigao iz jedne pretrage, a analiza je njegov ispis
/// („10, Ilica, Donji grad, …, Hrvatska") poslala u DRUGU, s dopisanim
/// „, Zagreb, Croatia" — i Nominatim to nije razumio. Ista klasa greške kao
/// četiri ocjene (<c>NALAZ-cetiri-ocjene.md</c>): dva puta do istog odgovora
/// se raziđu čim ih ima dva.
///
/// Sada: odabrani prijedlog nosi koordinatu i analiza provjerava samo nju
/// (<see cref="CheckAsync"/>); upisani tekst ide kroz ISTU pretragu kao
/// prijedlozi (<see cref="SearchAsync"/>), s istim filtrom područja. Ono što je
/// predloženo, analiza može naći — po građi, ne slučajno.
/// </summary>
public interface ICustomerAddressResolver
{
    /// <summary>Naziv područja za kupca, ili null kad ograničenja nema.</summary>
    string? AreaLabel { get; }

    Task<AddressSearchResult> SearchAsync(string query, CancellationToken ct = default);

    Task<AddressLookupStatus> CheckAsync(double lat, double lon, CancellationToken ct = default);

    /// <summary>
    /// Natpis i <c>address</c> objekt za koordinatu. Najbolji pokušaj: null kad
    /// geokoder ne odgovori — koordinata je i dalje valjana.
    /// </summary>
    Task<AddressHit?> ReverseAsync(double lat, double lon, CancellationToken ct = default);
}

public sealed class CustomerAddressResolver : ICustomerAddressResolver
{
    private static readonly IReadOnlyList<AddressHit> None = Array.Empty<AddressHit>();

    private readonly IGeoCodingClient _geocoding;
    private readonly IServiceArea _area;
    private readonly ILogger<CustomerAddressResolver> _log;

    public CustomerAddressResolver(
        IGeoCodingClient geocoding,
        IServiceArea area,
        ILogger<CustomerAddressResolver> log)
    {
        _geocoding = geocoding;
        _area = area;
        _log = log;
    }

    public string? AreaLabel => _area.IsRestricted ? _area.Label : null;

    public async Task<AddressSearchResult> SearchAsync(string query, CancellationToken ct = default)
    {
        GeoBounds? bounds = null;
        if (_area.IsRestricted)
        {
            try
            {
                bounds = await _area.GetBoundsAsync(ct);
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Područje usluge nije dostupno (granice)");
                return new AddressSearchResult(AddressLookupStatus.AreaUnavailable, None, None);
            }

            // Bez granica se geokoder NE pita: pretraga bez područja vratila bi
            // prijedloge koje analiza poslije mora odbiti.
            if (bounds == null)
                return new AddressSearchResult(AddressLookupStatus.AreaUnavailable, None, None);
        }

        List<AddressHit> hits;
        try
        {
            // Ograničeno: pravokutnik područja, BEZ dopisanog grada — „Samobor,
            // Zagreb, Croatia" je rušio mjesta u županiji. Neograničeno: stara
            // pretraga, da druga instalacija ne promijeni ponašanje bez razloga.
            var raw = bounds is { } b
                ? await _geocoding.RawForwardGeocodeBounded(query, b.West, b.South, b.East, b.North)
                : await _geocoding.RawForwardGeocode(query);
            hits = Parse(raw);
        }
        catch (Exception ex)
        {
            // Nominatim je vanjski servis; njegov kvar ne smije izgledati kao
            // greška kupca. „Nije nađeno", razlog u log.
            _log.LogWarning(ex, "Geokodiranje nije uspjelo za upit duljine {Len}", query?.Length ?? 0);
            return new AddressSearchResult(AddressLookupStatus.NotFound, None, None);
        }

        if (hits.Count == 0)
            return new AddressSearchResult(AddressLookupStatus.NotFound, None, None);

        if (!_area.IsRestricted)
            return new AddressSearchResult(AddressLookupStatus.Found, hits, None);

        IReadOnlyList<bool> inside;
        try
        {
            inside = await _area.ContainsAsync(hits.Select(h => (h.Lat, h.Lon)).ToList(), ct);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Provjera područja nije uspjela za {Count} pogodaka", hits.Count);
            return new AddressSearchResult(AddressLookupStatus.AreaUnavailable, None, None);
        }

        var insideHits = new List<AddressHit>();
        var outsideHits = new List<AddressHit>();
        for (var i = 0; i < hits.Count; i++)
            (inside[i] ? insideHits : outsideHits).Add(hits[i]);

        return insideHits.Count > 0
            ? new AddressSearchResult(AddressLookupStatus.Found, insideHits, outsideHits)
            : new AddressSearchResult(AddressLookupStatus.OutsideArea, None, outsideHits);
    }

    public async Task<AddressLookupStatus> CheckAsync(double lat, double lon, CancellationToken ct = default)
    {
        if (!_area.IsRestricted) return AddressLookupStatus.Found;

        try
        {
            // Granice prije točke: bez poligona bi ContainsAsync za SVE rekao
            // „izvan", i naš kvar bi kupcu izgledao kao „ta adresa nije pokrivena".
            if (await _area.GetBoundsAsync(ct) == null) return AddressLookupStatus.AreaUnavailable;

            var inside = await _area.ContainsAsync(new[] { (lat, lon) }, ct);
            return inside[0] ? AddressLookupStatus.Found : AddressLookupStatus.OutsideArea;
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Provjera područja nije uspjela za koordinatu");
            return AddressLookupStatus.AreaUnavailable;
        }
    }

    public async Task<AddressHit?> ReverseAsync(double lat, double lon, CancellationToken ct = default)
    {
        try
        {
            var raw = await _geocoding.RawReverseGeocode(lat, lon);
            if (string.IsNullOrWhiteSpace(raw)) return null;

            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return null;

            var display = doc.RootElement.TryGetProperty("display_name", out var d)
                          && d.ValueKind == JsonValueKind.String
                ? d.GetString()
                : null;
            // `JsonDocument` se oslobađa na kraju bloka — `address` se klonira.
            JsonElement? details = doc.RootElement.TryGetProperty("address", out var a) ? a.Clone() : null;
            return new AddressHit(lat, lon, display, details);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Obrnuto geokodiranje nije uspjelo");
            return null;
        }
    }

    /// <summary>
    /// Nominatimov niz → pogoci. SVI, ne prvih pet: filtar područja mora ići
    /// PRIJE rezanja, inače pet pogodaka izvan područja pojede popis i kupac
    /// ne dobije nijedan prijedlog iako ih ima.
    /// </summary>
    internal static List<AddressHit> Parse(string? raw)
    {
        var list = new List<AddressHit>();
        if (string.IsNullOrWhiteSpace(raw)) return list;

        using var doc = JsonDocument.Parse(raw);
        if (doc.RootElement.ValueKind != JsonValueKind.Array) return list;

        foreach (var el in doc.RootElement.EnumerateArray())
        {
            if (!el.TryGetProperty("lat", out var latEl) || !TryNum(latEl, out var lat)) continue;
            if (!el.TryGetProperty("lon", out var lonEl) || !TryNum(lonEl, out var lon)) continue;

            var display = el.TryGetProperty("display_name", out var d) && d.ValueKind == JsonValueKind.String
                ? d.GetString()
                : null;
            JsonElement? details = el.TryGetProperty("address", out var a) ? a.Clone() : null;

            list.Add(new AddressHit(lat, lon, display, details));
        }

        return list;
    }

    private static bool TryNum(JsonElement el, out double value)
    {
        // Nominatim vraća brojeve kao STRING; grana za broj ostaje za druge geokodere.
        if (el.ValueKind == JsonValueKind.Number) return el.TryGetDouble(out value);

        value = 0;
        return el.ValueKind == JsonValueKind.String
               && double.TryParse(el.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out value);
    }
}
