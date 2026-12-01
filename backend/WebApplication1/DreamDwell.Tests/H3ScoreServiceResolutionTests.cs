using DreamDwell.Services;
using System.Reflection;
using Xunit;

namespace DreamDwell.Tests;

public class H3ScoreServiceResolutionTests
{
    [Theory]
    [InlineData(9, new[] { 9, 10, 8, 7 })]
    [InlineData(10, new[] { 10, 9, 8, 7 })]
    [InlineData(6, new[] { 6, 10, 9, 8, 7 })]
    [InlineData(99, new[] { 10, 9, 8, 7 })]
    public void ResolutionCandidates_UseRequestedResolutionFirstWithoutDuplicates(
        int requested,
        int[] expected)
    {
        var method = typeof(H3ScoreService).GetMethod(
            "GetResolutionCandidates",
            BindingFlags.Static | BindingFlags.NonPublic);

        Assert.NotNull(method);
        var result = Assert.IsAssignableFrom<IReadOnlyList<int>>(
            method.Invoke(null, new object[] { requested }));
        Assert.Equal(expected, result);
    }

    // ── Provjera udaljenosti (6. 9. 2026.) ───────────────────────────────────
    //
    // Upit traži hex u okviru ±0,1° (±11 km) i uzima najbliži red BEZ provjere
    // koliko je daleko. Kad tražena verzija nema pokrivenost na toj lokaciji
    // (`1.1` je imala 4631 redak naspram 114873 u `1.2`), vraćao se hex
    // kilometrima dalje — kao ocjena TE adrese, bez ijednog upozorenja.
    // Gospodska 32 je tako dobila 7,9, dok hexovi koji je doista pokrivaju
    // imaju 9,66.
    //
    // DOKAZ DA PADAJU: vrati `MaxHexDistanceMeters` na konstantu (npr. 100000)
    // — granica prestane odbijati bilo što i oba testa padnu.

    private static double InvokeMaxDistance(int resolution)
    {
        var m = typeof(H3ScoreService).GetMethod(
            "MaxHexDistanceMeters", BindingFlags.Static | BindingFlags.NonPublic);
        Assert.NotNull(m);
        return (double)m!.Invoke(null, new object[] { resolution })!;
    }

    private static double InvokeHaversine(double lat1, double lon1, double lat2, double lon2)
    {
        var m = typeof(H3ScoreService).GetMethod(
            "HaversineMeters", BindingFlags.Static | BindingFlags.NonPublic);
        Assert.NotNull(m);
        return (double)m!.Invoke(null, new object[] { lat1, lon1, lat2, lon2 })!;
    }

    [Theory]
    [InlineData(10, 200)]
    [InlineData(9, 520)]
    [InlineData(8, 1_400)]
    [InlineData(7, 3_700)]
    public void MaxDistance_RasteSGrubljomRezolucijom(int resolution, double expected)
    {
        // Grublja ćelija pokriva veće područje, pa smije biti i dalje od točke.
        Assert.Equal(expected, InvokeMaxDistance(resolution));
    }

    [Fact]
    public void MaxDistance_NikadNijeReda_Kilometara_NaNajfinijojRezoluciji()
    {
        // Na res 10 je stranica heksa ~66 m. Granica od kilometra ondje bi
        // značila „bilo koji hex iz susjedne četvrti prolazi".
        Assert.True(InvokeMaxDistance(10) < 500,
            "granica na res 10 mora biti reda stotina metara, ne kilometara");
    }

    [Fact]
    public void Haversine_MjeriStvarnuUdaljenost()
    {
        // Gospodska 32 (~45.8010, 15.9490) i točka ~1,1 km sjevernije.
        double d = InvokeHaversine(45.8010, 15.9490, 45.8110, 15.9490);
        Assert.InRange(d, 1_050, 1_180);

        // Ista točka → nula.
        Assert.Equal(0.0, InvokeHaversine(45.8010, 15.9490, 45.8010, 15.9490), 3);
    }

    [Fact]
    public void UdaljenostVecaOdGranice_NaRes10_SeOdbija()
    {
        /* Sažetak zatečenog kvara u jednoj tvrdnji: hex 1,1 km dalje NIJE
           pokrivenost za res 10, ma koliko bio najbliži red u tablici. */
        double d = InvokeHaversine(45.8010, 15.9490, 45.8110, 15.9490);
        Assert.True(d > InvokeMaxDistance(10),
            "hex preko kilometra dalje mora pasti izvan granice za res 10");
    }
}
