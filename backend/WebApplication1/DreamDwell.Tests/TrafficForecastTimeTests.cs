using Core.Infrastructure.External.Routing.TomTom;
using DreamDwell.Controllers;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Prometne prognoze moraju pitati TomTom za sat koji piše u izvještaju.
///
/// Nađeno u izdanom izvještaju (Vilima Korajca 37, 28.9.2026.): „jutarnja
/// gužva" 24 min = „podne" 24 min, „popodnevna gužva" 22 min. Uzrok: vrijeme bez
/// zone pretvarano je u UTC po zoni SERVERA (UTC kontejner), pa je TomTom za
/// „08:00" dobio 08:00Z = 10:00 u Zagrebu. Ovi testovi drže da zidni sat do
/// TomToma stiže netaknut — bez obzira na zonu stroja na kojem se izvode.
/// </summary>
public class TrafficForecastTimeTests
{
    [Theory]
    [InlineData("2026-09-28T08:00:00", "2026-09-28T08:00:00")]
    [InlineData("2026-09-28T08:00", "2026-09-28T08:00:00")]
    [InlineData("2026-09-28T17:30:00.000", "2026-09-28T17:30:00")]
    public void Zidni_sat_ide_TomTomu_bez_pretvorbe(string raw, string expected)
    {
        Assert.True(DepartureTime.TryParse(raw, out var at));
        Assert.NotNull(at);
        Assert.True(at!.Value.IsLocalWallClock);
        // Bez „Z" i bez pomaka: TomTom tada pretpostavlja zonu ISHODIŠTA.
        Assert.Equal(expected, at.Value.Value);
    }

    [Theory]
    [InlineData("2026-09-28T06:00:00Z", "2026-09-28T06:00:00Z")]
    [InlineData("2026-09-28T06:00:00.000Z", "2026-09-28T06:00:00Z")]
    [InlineData("2026-09-28T08:00:00+02:00", "2026-09-28T06:00:00Z")]
    public void Trenutak_sa_zonom_ostaje_isti_trenutak(string raw, string expected)
    {
        Assert.True(DepartureTime.TryParse(raw, out var at));
        Assert.False(at!.Value.IsLocalWallClock);
        Assert.Equal(expected, at.Value.Value);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("now")]
    public void Prazno_je_sada(string? raw)
    {
        Assert.True(DepartureTime.TryParse(raw, out var at));
        Assert.Null(at);
    }

    [Theory]
    [InlineData("28.9.2026 08:00")]
    [InlineData("2026-09-28 08:00")]
    [InlineData("sutra u 8")]
    [InlineData("2026-13-40T08:00:00")]
    public void Neispravan_oblik_se_odbija(string raw)
    {
        Assert.False(DepartureTime.TryParse(raw, out _));
    }

    [Fact]
    public void Termin_je_zidni_sat_u_zoni_adrese_a_ne_servera()
    {
        // Ponedjeljak 28.9.2026. u 09:30 na adresi: 08:00 je prošlo → utorak.
        var nowLocal = new DateTime(2026, 9, 28, 9, 30, 0, DateTimeKind.Unspecified);
        var at = CustomerCommuteController.SlotDate("08:00", wantWeekend: false, nowLocal);

        Assert.Equal(new DateTime(2026, 9, 29, 8, 0, 0), at);
        Assert.Equal("2026-09-29T08:00:00", DepartureTime.LocalWallClock(at).Value);
    }

    [Fact]
    public void Termin_koji_jos_nije_prosao_ostaje_danas()
    {
        var nowLocal = new DateTime(2026, 9, 28, 7, 59, 0, DateTimeKind.Unspecified);
        Assert.Equal(new DateTime(2026, 9, 28, 8, 0, 0), CustomerCommuteController.SlotDate("08:00", false, nowLocal));
    }

    [Fact]
    public void Vikend_termin_je_prva_sljedeca_subota_ili_nedjelja()
    {
        var nowLocal = new DateTime(2026, 9, 28, 9, 30, 0, DateTimeKind.Unspecified); // ponedjeljak
        Assert.Equal(new DateTime(2026, 10, 3, 16, 0, 0), CustomerCommuteController.SlotDate("16:00", true, nowLocal));
    }
}
