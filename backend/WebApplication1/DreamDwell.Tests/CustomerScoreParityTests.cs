using Core.Geo;
using Core.Infrastructure.Data.Models;
using Core.Models.Generic;
using Core.Services.DataServices;
using DreamDwell.Controllers;
using DreamDwell.Services;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// „Ocjenjuje se nad svime, prikazuje filtrirano" — cijelo pravilo u jednoj
/// tvrdnji (PLAN-analiza-v2, BLOK 2d).
///
/// Isti ulaz, dva tokena: jedan bez suženja, jedan s ugašenim <c>education</c>.
/// Total mora biti IDENTIČAN, a broj vidljivih redaka različit. Kad ovaj test
/// padne na totalu, netko je preselio filtriranje PRIJE izračuna — i ista
/// adresa opet dobiva ocjenu ovisno o paketu.
///
/// DOKAZ DA TEST HVATA GREŠKU: privremeno premještanje
/// <c>_categoryFilter.FilterAsync</c> ispred <c>ComputeTotalScore</c> u
/// <c>ScienceScoreCalculator</c> ruši <see cref="UgasenaEducation_IstiTotalDrugiRedovi"/>
/// (provjereno ručno i vraćeno).
/// </summary>
public class CustomerScoreParityTests
{
    private static readonly Guid FullCustomer  = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid LimitedCustomer = Guid.Parse("22222222-2222-2222-2222-222222222222");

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

    /// <summary>
    /// Sve što kalkulator traži od IConfigurationService je GetAllCategories;
    /// sve ostalo baca da se nepažnja (novi poziv iz kalkulatora) vidi odmah.
    /// </summary>
    private sealed class StubConfigurationService(List<Categories> categories) : IConfigurationService
    {
        public Task<List<Categories>> GetAllCategories() => Task.FromResult(categories);

        public Task<bool> Add() => throw new NotSupportedException();
        public Task<bool> Update() => throw new NotSupportedException();
        public Task<bool> Delete() => throw new NotSupportedException();
        public Task<bool> Get() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTyped() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTypedPoints() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTypedPolygonPoints() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTypedLines() => throw new NotSupportedException();
        public Task<List<ConfigurationModel>> GetAllTypedAreas() => throw new NotSupportedException();
        public Task<ConfigurationModel?> GetTypedById(int id) => throw new NotSupportedException();
        public Task<ConfigurationModel> CreateTyped(ConfigurationModel config) => throw new NotSupportedException();
        public Task<ConfigurationModel?> UpdateTyped(int id, ConfigurationModel config) => throw new NotSupportedException();
        public Task<bool> DeleteTyped(int id) => throw new NotSupportedException();
        public string BuildQuery(string tableName, List<string> columnNames) => throw new NotSupportedException();
        public string BuildPolygonToPointQuery(string tableName, List<string> columnNames, string typeColumn) => throw new NotSupportedException();
        public string BuildTypedQuery(string tableName, List<string> columnNames, string typeColumn) => throw new NotSupportedException();
        public string BuildPolygonQuery(string tableName, List<string> columnNames, string typeColumn) => throw new NotSupportedException();
        public Task<List<PointGenericConfigModel>> GetWithingPolygon(string wktPolygon, string query) => throw new NotSupportedException();
        public Task<List<PointGenericConfigTypedModel>> GetTypedWithinPolygon(string polygonWkt, string query, string typeField) => throw new NotSupportedException();
        public Task<List<PolygonGenericConfigTypedModel>> GetTypedPolygonsWithinPolygon(string polygonWkt, string query, string typeField) => throw new NotSupportedException();
        public string BuildGroupedQuery(string tableName, List<string> columnNames) => throw new NotSupportedException();
        public Task<List<PointGenericGroupedModel>> GetGroupedWithinPolygon(string polygonWkt, string query) => throw new NotSupportedException();
        public Task<string> GetPolygonWkt(CoordinateModel coordinate, string costing, int time) => throw new NotSupportedException();
        public Task<List<object>> GetPoiData(string tableName, int limit = 100, int offset = 0,
            string? fclass = null, string? search = null, bool? validated = null) => throw new NotSupportedException();
        public Task<int> CountPoiData(string tableName, string? fclass = null, string? search = null,
            bool? validated = null) => throw new NotSupportedException();
        public Task<List<object>> GetPoiDataWithinPolygon(string tableName, string polygonWkt) => throw new NotSupportedException();
        public Task<bool> DeletePoiRecord(string tableName, int id) => throw new NotSupportedException();
        public Task<object?> UpdatePoiRecord(string tableName, int id, Dictionary<string, object> recordData) => throw new NotSupportedException();
        public Task<List<string>> GetAvailableTables() => throw new NotSupportedException();
        public Task<HashSet<string>> GetExistingTableNames() => throw new NotSupportedException();
        public Task<HashSet<string>> GetTableColumns(string tableName) => throw new NotSupportedException();
        public Task<List<object>> GetRawData(string query) => throw new NotSupportedException();
        public Task<bool> ExecuteRawQuery(string query) => throw new NotSupportedException();
        public Task<List<Icons>> GetAllIcons() => throw new NotSupportedException();
        public Task<Categories> CreateCategory(Categories category) => throw new NotSupportedException();
        public Task<Categories?> UpdateCategory(int id, Categories category) => throw new NotSupportedException();
        public Task<bool> DeleteCategory(int id) => throw new NotSupportedException();
        public Task<Icons> CreateIcon(Icons icon) => throw new NotSupportedException();
        public Task<Icons?> UpdateIcon(int id, Icons icon) => throw new NotSupportedException();
        public Task<bool> DeleteIcon(int id) => throw new NotSupportedException();
        public string BuildTypedQueryWithFiltering(string tableName, List<string> columnNames, string typeColumn, List<string> typeValues) => throw new NotSupportedException();
    }

    /// <summary>
    /// Tri kategorije po sekcijama: education (škole), parks_greenery (parkovi)
    /// i jednu bez oznaka → objects_in_reach. Težine različite, da total zaista
    /// ovisi o svim trima redovima.
    /// </summary>
    private static List<Categories> Categories() => new()
    {
        new Categories { Id = 1, Name = "Osnovne škole", DefaultWeight = 8, SemanticTags = new[] { "education" } },
        new Categories { Id = 2, Name = "Parkovi", DefaultWeight = 6, SemanticTags = new[] { "green" } },
        new Categories { Id = 3, Name = "Trgovine", DefaultWeight = 4, SemanticTags = null },
    };

    private static ScoreCalculationFromDataRequest Request() => new()
    {
        Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
        PointPois = new List<PointPoiGroup>
        {
            // Škole: blizu — dobra ocjena. Da total ovisi o njima, težina 8.
            new()
            {
                CategoryId = 1,
                Pois = new List<PointPoiData>
                {
                    new() { Latitude = 45.8105, Longitude = 15.9805 },
                    new() { Latitude = 45.8110, Longitude = 15.9810 },
                },
            },
            new()
            {
                CategoryId = 2,
                Pois = new List<PointPoiData> { new() { Latitude = 45.8200, Longitude = 15.9900 } },
            },
            new()
            {
                CategoryId = 3,
                Pois = new List<PointPoiData> { new() { Latitude = 45.8090, Longitude = 15.9790 } },
            },
        },
        PolygonPois = new List<PolygonPoiGroup>(),
    };

    private static async Task<ScienceScoreResponse> CalculateAsync(HashSet<string> enabled, Guid? tokenId)
    {
        // InMemory baza: CenterProximityConfig nema redaka → FindAsync vraća
        // null → bonus se ne primjenjuje, jednako za obje strane usporedbe.
        var options = new DbContextOptionsBuilder<DreamDwellContext>()
            .UseInMemoryDatabase($"parity-{Guid.NewGuid():N}")
            .Options;
        using var context = new InMemoryContext(options);

        var calculator = new ScienceScoreCalculator(
            new StubConfigurationService(Categories()),
            context,
            new CustomerCategoryFilter(new FixedGate(enabled)),
            ScoringTestConfig.Off());

        return await calculator.CalculateAsync(Request(), tokenId);
    }

    /// <summary>
    /// Npgsql mapira jsonb stupce (<c>Dictionary</c> i <c>JsonDocument</c>) koje
    /// InMemory ne zna; ovdje se ignoriraju jer test te retke ni ne dira, a bez
    /// toga pada već validacija modela — dakle svaki test u razredu, s porukom
    /// o entitetu koji s ocjenama nema veze.
    ///
    /// POPIS SE NE POGAĐA. Prva verzija je nabrojala Dictionary stupce i
    /// promašila <c>PlannedProjectCandidate.RawJson</c> (`JsonDocument`), pa
    /// oba testa nikad nisu prošla — bili su napisani, ne pokrenuti. Kad se
    /// doda novi jsonb stupac, ovaj popis se dopunjuje tek kad test padne;
    /// poruka tada imenuje točno svojstvo koje fali.
    /// </summary>
    private sealed class InMemoryContext(DbContextOptions<DreamDwellContext> options)
        : DreamDwellContext(options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);
            modelBuilder.Entity<CustomerAccessToken>().Ignore(e => e.SectionOverride);
            modelBuilder.Entity<PlannedProjectSource>().Ignore(e => e.QueryParams);
            modelBuilder.Entity<PlannedProjectSource>().Ignore(e => e.FieldMapping);
            modelBuilder.Entity<PlannedProjectSource>().Ignore(e => e.CategoryMapping);
            modelBuilder.Entity<PlannedProjectSource>().Ignore(e => e.StatusMapping);
            modelBuilder.Entity<PlannedProjectCandidate>().Ignore(e => e.RawJson);
        }
    }

    private static HashSet<string> AllSections() => new(StringComparer.Ordinal)
        { "education", "parks_greenery", "public_transport", "objects_in_reach" };

    private static HashSet<string> WithoutEducation() => new(StringComparer.Ordinal)
        { "parks_greenery", "public_transport", "objects_in_reach" };

    [Fact]
    public async Task UgasenaEducation_IstiTotalDrugiRedovi()
    {
        var full = await CalculateAsync(AllSections(), FullCustomer);
        var limited = await CalculateAsync(WithoutEducation(), LimitedCustomer);

        // Cijelo pravilo: total je izračunat nad svime pa ne ovisi o paketu…
        Assert.Equal(full.TotalScore, limited.TotalScore);

        // …a redovi u odgovoru ipak se razlikuju (škole su izašle).
        Assert.Equal(3, full.Categories.Count);
        Assert.Equal(2, limited.Categories.Count);
        Assert.DoesNotContain(limited.Categories, c => c.CategoryId == 1);
    }

    [Fact]
    public async Task InterniKorisnik_VidiSveRetke()
    {
        var internalView = await CalculateAsync(WithoutEducation(), null);
        Assert.Equal(3, internalView.Categories.Count);
        Assert.Equal(internalView.TotalScore, (await CalculateAsync(AllSections(), FullCustomer)).TotalScore);
    }
}
