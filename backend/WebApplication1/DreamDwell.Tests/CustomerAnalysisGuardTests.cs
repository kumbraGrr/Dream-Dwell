using DreamDwell.Services.Customer;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Pravila propusnice za kupčevu analizu.
///
/// Ovo je granica između „platio je jednu lokaciju" i „ima ključ za cijeli
/// grad". Kad popusti, ništa ne padne — samo netko dobije više nego što je
/// platio, i to se ne vidi dok se ne pogleda evidencija.
/// </summary>
public class CustomerAnalysisGuardTests
{
    private static readonly DateTime Now = new(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc);

    // ── Udaljenost ───────────────────────────────────────────────────────────

    [Fact]
    public void IstaTocka_NulaKilometara()
    {
        Assert.Equal(0, CustomerAnalysisGuard.DistanceKm(45.81, 15.97, 45.81, 15.97), 6);
    }

    [Fact]
    public void ZagrebSplit_JeOko259Kilometara()
    {
        // Zračna linija Zagreb–Split je 259 km (provjereno, ne po sjećanju).
        // Hvata zamjenu lat/lon i krivi radijus Zemlje.
        var d = CustomerAnalysisGuard.DistanceKm(45.815, 15.982, 43.508, 16.440);
        Assert.InRange(d, 250, 270);
    }

    [Fact]
    public void JedanStupanjSirine_JeOko111Km()
    {
        var d = CustomerAnalysisGuard.DistanceKm(45.0, 15.0, 46.0, 15.0);
        Assert.InRange(d, 110, 112);
    }

    // ── Rok ──────────────────────────────────────────────────────────────────

    [Fact]
    public void SvjezaPropusnica_Vrijedi()
    {
        Assert.False(CustomerAnalysisGuard.IsExpired(Now.AddMinutes(-5), Now, 15));
    }

    [Fact]
    public void StaraPropusnica_NeVrijedi()
    {
        Assert.True(CustomerAnalysisGuard.IsExpired(Now.AddMinutes(-16), Now, 15));
    }

    [Fact]
    public void TocnoNaRoku_JosVrijedi()
    {
        // Granicu je lako napisati kao >= i skratiti rok za cijeli korak.
        Assert.False(CustomerAnalysisGuard.IsExpired(Now.AddMinutes(-15), Now, 15));
    }

    // ── Pokrivenost lokacije ─────────────────────────────────────────────────

    [Fact]
    public void BlizuAnalize_Prolazi()
    {
        Assert.True(CustomerAnalysisGuard.CoversLocation(45.81, 15.97, 45.815, 15.975, 2.0));
    }

    [Fact]
    public void DrugiKrajGrada_NeProlazi()
    {
        // ~10 km — jedna plaćena analiza ne smije pokrivati cijeli grad.
        Assert.False(CustomerAnalysisGuard.CoversLocation(45.81, 15.97, 45.90, 15.97, 2.0));
    }

    [Fact]
    public void ZahtjevBezKoordinata_Prolazi()
    {
        // Konfiguracija, katalozi i razine cijena nemaju lokaciju; odbijanje bi
        // srušilo pola izvještaja, a njima se grad ne može „pomesti".
        Assert.True(CustomerAnalysisGuard.CoversLocation(45.81, 15.97, null, null, 2.0));
    }

    [Fact]
    public void AnalizaBezKoordinata_NeBlokira()
    {
        Assert.True(CustomerAnalysisGuard.CoversLocation(null, null, 45.81, 15.97, 2.0));
    }

    // ── Izvlačenje koordinata iz zahtjeva ────────────────────────────────────

    [Fact]
    public void IzravniArgumenti()
    {
        var (lat, lon) = CustomerAnalysisGuard.ExtractCoordinates(
            new Dictionary<string, object?> { ["lat"] = 45.81, ["lon"] = 15.97 });
        Assert.Equal(45.81, lat);
        Assert.Equal(15.97, lon);
    }

    [Fact]
    public void RazlicitaImena_Latitude_Longitude()
    {
        var (lat, lon) = CustomerAnalysisGuard.ExtractCoordinates(
            new Dictionary<string, object?> { ["latitude"] = 45.81, ["longitude"] = 15.97 });
        Assert.Equal(45.81, lat);
        Assert.Equal(15.97, lon);
    }

    private class Body
    {
        public double Lat { get; set; }
        public double Lng { get; set; }
    }

    [Fact]
    public void KoordinateIzTijelaZahtjeva()
    {
        var (lat, lon) = CustomerAnalysisGuard.ExtractCoordinates(
            new Dictionary<string, object?> { ["request"] = new Body { Lat = 45.81, Lng = 15.97 } });
        Assert.Equal(45.81, lat);
        Assert.Equal(15.97, lon);
    }

    [Fact]
    public void KoordinateKaoTekst()
    {
        // Query parametri znaju stići kao string; točka je decimalni separator
        // bez obzira na lokalizaciju poslužitelja.
        var (lat, lon) = CustomerAnalysisGuard.ExtractCoordinates(
            new Dictionary<string, object?> { ["lat"] = "45.81", ["lon"] = "15.97" });
        Assert.Equal(45.81, lat);
        Assert.Equal(15.97, lon);
    }

    [Fact]
    public void SamoSirinaBezDuzine_NijeLokacija()
    {
        var (lat, lon) = CustomerAnalysisGuard.ExtractCoordinates(
            new Dictionary<string, object?> { ["lat"] = 45.81 });
        Assert.Null(lat);
        Assert.Null(lon);
    }

    [Fact]
    public void BesmislenaVrijednost_SeOdbacuje()
    {
        // `x`/`y` u nekom drugom značenju ne smiju proći kao koordinate.
        var (lat, lon) = CustomerAnalysisGuard.ExtractCoordinates(
            new Dictionary<string, object?> { ["y"] = 5000.0, ["x"] = 9000.0 });
        Assert.Null(lat);
        Assert.Null(lon);
    }

    [Fact]
    public void ZahtjevBezIcega_NeRusiNista()
    {
        var (lat, lon) = CustomerAnalysisGuard.ExtractCoordinates(
            new Dictionary<string, object?> { ["q"] = "Ilica 1", ["page"] = 2 });
        Assert.Null(lat);
        Assert.Null(lon);
    }

    [Fact]
    public void NullVrijednosti_NeRuseRefleksiju()
    {
        var (lat, lon) = CustomerAnalysisGuard.ExtractCoordinates(
            new Dictionary<string, object?> { ["request"] = null, ["lat"] = null });
        Assert.Null(lat);
        Assert.Null(lon);
    }

    // ── Granica brave: što ona NE vidi ───────────────────────────────────────

    private class CoordinateLike
    {
        public double Lat { get; set; }
        public double Lon { get; set; }
    }

    private class RouteLikeBody
    {
        public List<CoordinateLike> Locations { get; set; } = new();
    }

    /// <summary>
    /// KOORDINATE U LISTI SU NEVIDLJIVE BRAVI — i to je namjerno zabilježeno.
    ///
    /// `ExtractCoordinates` gleda samo skalarna svojstva prve razine. Tijelo
    /// oblika <c>{ locations: [{lat,lon},{lat,lon}] }</c> — kakvo šalje
    /// <c>RoutingController</c> — ne daje ništa, pa `CoversLocation` propusti
    /// zahtjev bez provjere.
    ///
    /// To NIJE greška koju treba popraviti u ovoj funkciji. Ishodište bi i dalje
    /// dolazilo iz zahtjeva, a napadač ga bira; „popravak" bi samo pomaknuo rupu
    /// jedan sloj dublje i dao lažni osjećaj zaštite. Ispravno je da endpointi s
    /// takvim tijelom kupcu uopće nisu otvoreni — `RoutingController` je zato
    /// samo interni, a kupčev put ide kroz `CustomerCommuteController`, koji
    /// ishodište čita iz evidencije.
    ///
    /// Test postoji da bi sljedeći čitatelj, koji ovo otkrije, znao da smo znali.
    /// </summary>
    [Fact]
    public void KoordinateUListi_BravaIhNeVidi()
    {
        var (lat, lon) = CustomerAnalysisGuard.ExtractCoordinates(
            new Dictionary<string, object?>
            {
                ["request"] = new RouteLikeBody
                {
                    Locations =
                    {
                        new CoordinateLike { Lat = 45.81, Lon = 15.97 },
                        new CoordinateLike { Lat = 42.65, Lon = 18.09 },
                    },
                },
            });

        Assert.Null(lat);
        Assert.Null(lon);

        // Posljedica, izgovorena naglas: takav zahtjev prolazi bez ograničenja
        // udaljenosti. Zato shema za kupca na tim endpointima ne smije stajati.
        Assert.True(CustomerAnalysisGuard.CoversLocation(45.81, 15.97, lat, lon, 2.0));
    }
}
