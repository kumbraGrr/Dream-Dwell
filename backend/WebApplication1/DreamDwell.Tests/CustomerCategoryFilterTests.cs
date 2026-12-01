using DreamDwell.Services.Customer;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Brava na retcima POI kategorija (HANDOFF korak 2).
///
/// Kad popusti, kupac u mrežnom prometu vidi kategorije koje nije platio —
/// ništa ne pada, samo curi. Zato testovi rade s lažnim gate-om čiji je popis
/// dozvoljenih ključeva eksplicitan.
/// </summary>
public class CustomerCategoryFilterTests
{
    // `string?[]`: oznake smiju biti null elementi (kategorija s praznim
    // retkom u SemanticTags) — baš taj slučaj testira redak 7 dolje.
    private sealed record Row(int Id, string?[]? Tags);

    private sealed class FixedGate(HashSet<string> enabled) : ICustomerSectionGate
    {
        public Task<bool> IsEnabledAsync(string sectionKey, Guid? customerTokenId, CancellationToken ct = default)
            => Task.FromResult(enabled.Contains(sectionKey));

        public Task<HashSet<string>> EnabledKeysAsync(
            IEnumerable<string> candidateKeys,
            Guid? customerTokenId,
            CancellationToken ct = default)
            => Task.FromResult(candidateKeys.Where(enabled.Contains).ToHashSet(StringComparer.Ordinal));
    }

    private static readonly Guid Customer = Guid.Parse("11111111-1111-1111-1111-111111111111");

    private static List<Row> Rows() => new()
    {
        new(1, new[] { "education" }),
        new(2, new[] { "walkability-edu" }),
        new(3, new[] { "green" }),
        new(4, new[] { "transport", "walkability-transit" }),
        new(5, new[] { "neka-nova-oznaka" }), // nepoznata → objects_in_reach
        new(6, null),                          // bez oznaka → objects_in_reach
        new(7, new[] { null, "green" }),       // null oznaka se preskače
    };

    private static async Task<List<Row>> Run(HashSet<string> enabled, Guid? tokenId)
    {
        var filter = new CustomerCategoryFilter(new FixedGate(enabled));
        return await filter.FilterAsync(Rows(), r => r.Tags, tokenId);
    }

    // ── Interni korisnik vidi sve ───────────────────────────────────────────

    [Fact]
    public async Task Interni_Jwt_VidiSveRetke()
    {
        var result = await Run(new HashSet<string>(), null);
        Assert.Equal(7, result.Count);
    }

    // ── Presjek po sekciji ──────────────────────────────────────────────────

    [Fact]
    public async Task UgasenaEducation_PaliSamoEducationRetke()
    {
        var enabled = new HashSet<string>(StringComparer.Ordinal)
            { "parks_greenery", "public_transport", "objects_in_reach" };
        var result = await Run(enabled, Customer);
        Assert.Equal(new[] { 3, 4, 5, 6, 7 }, result.Select(r => r.Id));
    }

    [Fact]
    public async Task UgasenObjectsInReach_PaliNepoznateIBezOznaka()
    {
        var enabled = new HashSet<string>(StringComparer.Ordinal)
            { "education", "parks_greenery", "public_transport" };
        var result = await Run(enabled, Customer);
        Assert.Equal(new[] { 1, 2, 3, 4, 7 }, result.Select(r => r.Id));
    }

    [Fact]
    public async Task SveUgaseno_PrazanOdgovor()
    {
        var result = await Run(new HashSet<string>(StringComparer.Ordinal), Customer);
        Assert.Empty(result);
    }

    // ── Mapiranje oznaka ────────────────────────────────────────────────────

    [Theory]
    [InlineData("education", "education")]
    [InlineData("walkability-edu", "education")]
    [InlineData("green", "parks_greenery")]
    [InlineData("walkability-parks", "parks_greenery")]
    [InlineData("transport", "public_transport")]
    [InlineData("walkability-transit", "public_transport")]
    [InlineData("nepoznata", "objects_in_reach")]
    public void SectionOf_MapiraOznake(string tag, string expected)
    {
        Assert.Equal(expected, CustomerCategoryFilter.SectionOf(new[] { tag }));
    }

    [Fact]
    public void SectionOf_NullVracaObjectsInReach()
    {
        Assert.Equal("objects_in_reach", CustomerCategoryFilter.SectionOf(null));
    }

    [Fact]
    public async Task PraznaLista_ProlaziBezMijenjanja()
    {
        var filter = new CustomerCategoryFilter(new FixedGate(new HashSet<string>()));
        var result = await filter.FilterAsync(new List<Row>(), r => r.Tags, Customer);
        Assert.Empty(result);
    }
}
