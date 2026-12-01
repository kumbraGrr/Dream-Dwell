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
/// Privremeni parametri kategorije (<c>CategoryOverrides</c>) — ekran za
/// ugađanje ocjene u Manageru.
///
/// ZAŠTO POSTOJI
/// ─────────────
/// Klizači u sučelju mijenjaju težine i oblik krivulje i odmah traže novu
/// ocjenu. Da se to radilo upisom u bazu, svaki pomak klizača bio bi trajna
/// izmjena produkcijske konfiguracije — pa ide kao override po zahtjevu.
///
/// ⚠ NAJVAŽNIJI TEST U OVOJ DATOTECI JE
/// <see cref="OverrideNeMijenjaUlazneKategorije"/>.
/// <c>ConfigurationService.GetAllCategories()</c> vraća entitete koje EF PRATI.
/// Da se override upisao na njih umjesto na kopiju, prvi sljedeći
/// <c>SaveChanges</c> u istom zahtjevu spremio bi privremene težine u bazu —
/// ekran za ugađanje bi tiho mijenjao konfiguraciju svakim pomakom klizača, i
/// to bez ijedne poruke. Taj test čuva bazu, ne udobnost.
///
/// DOKAZI DA PADAJU (svaki provjeren mutacijom i vraćen):
///  • <see cref="OverrideMijenjaOcjenu"/> — neka <c>ApplyTuning</c> vraća
///    ulaznu listu nepromijenjeno (`return categories;` na vrhu): ocjene se
///    izjednače i tvrdnja o razlici padne.
///  • <see cref="OverrideNeMijenjaUlazneKategorije"/> — zamijeni klon izravnim
///    pisanjem po `cat` (`cat.TotalScoreWeight = t.TotalScoreWeight`): ulazna
///    kategorija ostane izmijenjena i test pocrveni.
///  • <see cref="OverrideJedneKategorijeNeDiraOstale"/> — primijeni override na
///    svaku kategoriju bez provjere `TryGetValue`.
///  • <see cref="PenalizeAbsenceSeMozePrivremenoUkljuciti"/> — izostavi
///    `PenalizeAbsence` iz `ApplyTuning`: redak „no_data" se ne pojavi.
/// </summary>
public class ScienceTuningOverrideTests
{
    private const int MarketId = 99;

    // ── Harness ───────────────────────────────────────────────────────────────
    // Isti obrazac kao `ScienceAbsencePenaltyTests` i `CustomerScoreParityTests`.
    // Kopija, a ne zajednička baza, jer su ondje `private sealed` ugniježđene
    // klase; izvlačenje bi diralo dvije datoteke koje su zelene.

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

    private static async Task<ScienceScoreResponse> CalculateAsync(
        List<Categories> categories,
        ScoreCalculationFromDataRequest request,
        Microsoft.Extensions.Configuration.IConfiguration? scoringConfig = null)
    {
        var options = new DbContextOptionsBuilder<DreamDwellContext>()
            .UseInMemoryDatabase($"tuning-{Guid.NewGuid():N}")
            .Options;
        using var context = new InMemoryContext(options);

        var calculator = new ScienceScoreCalculator(
            new StubConfigurationService(categories),
            context,
            new CustomerCategoryFilter(new FixedGate(AllSections())),
            scoringConfig ?? ScoringTestConfig.Off());

        return await calculator.CalculateAsync(request, null);
    }

    private static HashSet<string> AllSections() => new(StringComparer.Ordinal)
        { "education", "parks_greenery", "public_transport", "objects_in_reach" };

    // ── Fixture ───────────────────────────────────────────────────────────────

    private static List<Categories> Categories() => new()
    {
        new Categories { Id = 1, Name = "Osnovne škole", DefaultWeight = 8, TotalScoreWeight = 8 },
        new Categories { Id = 2, Name = "Parkovi", DefaultWeight = 6, TotalScoreWeight = 6 },
        new Categories { Id = 3, Name = "Trgovine", DefaultWeight = 4, TotalScoreWeight = 4 },
        new Categories
        {
            Id = MarketId,
            Name = "Tržnice",
            DefaultWeight = 1,
            TotalScoreWeight = 1,
            TopNPois = 1,
            NoPresentWeight = 1.0,
            PenalizeAbsence = false,
        },
    };

    /// <summary>
    /// Škole daleko (slaba ocjena), parkovi i trgovine gusto uz lokaciju (dobra).
    ///
    /// ⚠ GUSTOĆA JE DIO TVRDNJE, NE UKRAS. Prva verzija je imala PO JEDAN POI po
    /// kategoriji; kvaliteta je `1 - exp(-raw/15)`, pa je jedan sadržaj davao
    /// ocjenu ~1,6 i cijeli prosjek je pao na ~1,3. Kazna za odsutnost daje 2,35
    /// — dakle VIŠE od tog prosjeka, pa je uključivanje kazne total DIZALO.
    /// Test je pao i bio je u pravu: tvrdnja „kazna spušta ocjenu" vrijedi samo
    /// kad je ostatak bolji od kazne. Deset bliskih sadržaja diže parkove i
    /// trgovine na ~5,4 i prosjek na ~3,4, gdje tvrdnja ima smisla.
    /// </summary>
    private static List<PointPoiGroup> Groups() => new()
    {
        // Škole ~4,5 km — izvan `maxKm` (2,0 iz `DefaultParams`), ocjena na dnu.
        // Zato dizanje NJIHOVE težine spušta total u `OverrideMijenjaOcjenu`.
        new()
        {
            CategoryId = 1,
            Pois = new List<PointPoiData> { new() { Latitude = 45.8400, Longitude = 16.0200 } },
        },
        new() { CategoryId = 2, Pois = Blizu(0.0002) },
        new() { CategoryId = 3, Pois = Blizu(0.0001) },
    };

    /// <summary>Deset sadržaja u nekoliko stotina metara — dovoljno za zasićenje.</summary>
    private static List<PointPoiData> Blizu(double korak) =>
        Enumerable.Range(1, 10)
            .Select(i => new PointPoiData
            {
                Latitude = 45.81 + korak * i,
                Longitude = 15.98 + korak * i,
            })
            .ToList();

    private static ScoreCalculationFromDataRequest Request(
        Dictionary<int, CategoryTuning>? overrides = null)
        => new()
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = Groups(),
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = new HashSet<int> { 1, 2, 3, MarketId },
            CategoryOverrides = overrides,
        };

    // ── Testovi ───────────────────────────────────────────────────────────────

    /// <summary>
    /// Doseg od 15 min hoda (<c>Scoring:WalkReachKm</c>) mora doći do ocjene
    /// KROZ POSTAVKU, ne samo kao argument funkcije.
    ///
    /// Dokaz da pada: makni `_walkReachKm` iz poziva `ScoreCategory` u
    /// <c>ScienceScoreCalculator</c> — ocjena i broj ostanu isti s prekidačem i
    /// bez njega, a upravo je to tiha greška koju ovaj test lovi (jedinični
    /// testovi ocjene bi i dalje bili zeleni).
    /// </summary>
    [Fact]
    public async Task DosegPjesacenjaSeCitaIzPostavke()
    {
        // Trgovine (kategorija 3) na ~1,5 km: unutar stare granice (2 km),
        // izvan dosega od 15 min hoda (1,25 km).
        var request = new ScoreCalculationFromDataRequest
        {
            Location = new LocationModel { Latitude = 45.81, Longitude = 15.98 },
            PointPois = new List<PointPoiGroup>
            {
                new()
                {
                    CategoryId = 3,
                    Pois = new List<PointPoiData>
                    {
                        new() { Latitude = 45.8235, Longitude = 15.98 },
                        new() { Latitude = 45.8240, Longitude = 15.98 },
                    },
                },
            },
            PolygonPois = new List<PolygonPoiGroup>(),
            QueriedCategoryIds = new HashSet<int> { 3 },
        };

        var bez = await CalculateAsync(Categories(), request);
        var sa  = await CalculateAsync(Categories(), request, ScoringTestConfig.WalkReach(1.25));

        var bezTrgovina = bez.Categories.Single(c => c.CategoryId == 3);
        var saTrgovina  = sa.Categories.Single(c => c.CategoryId == 3);

        Assert.Equal(2, bezTrgovina.Count);
        Assert.Equal(0, saTrgovina.Count);
        Assert.True(saTrgovina.Score < bezTrgovina.Score,
            $"sadržaj izvan 15 min hoda ne smije dizati ocjenu (bez: {bezTrgovina.Score}, sa: {saTrgovina.Score})");
        // Najbliži ostaje za prikaz i kad je izvan dosega.
        Assert.NotNull(saTrgovina.NearestDistanceKm);
    }

    [Fact]
    public async Task OverrideMijenjaOcjenu()
    {
        var bez = await CalculateAsync(Categories(), Request());

        // Škole su daleko i slabo ocijenjene; dizanjem njihove težine s 8 na 40
        // total mora PASTI.
        var sa = await CalculateAsync(Categories(), Request(new()
        {
            [1] = new CategoryTuning { TotalScoreWeight = 40 },
        }));

        Assert.True(sa.TotalScore < bez.TotalScore,
            $"veća težina slabe kategorije mora spustiti total (bez: {bez.TotalScore}, sa: {sa.TotalScore})");
    }

    [Fact]
    public async Task OverrideNeMijenjaUlazneKategorije()
    {
        // ⚠ Ovo je test koji čuva BAZU. `GetAllCategories()` u produkciji vraća
        // EF-praćene entitete; mutacija bi ih spremila pri prvom SaveChanges.
        var cats = Categories();

        await CalculateAsync(cats, Request(new()
        {
            [1] = new CategoryTuning
            {
                TotalScoreWeight = 40,
                DistanceDecayFactorKm = 0.05,
                TopNPois = 1,
                ReferenceAccessibilityA = 0.5,
                NoPresentWeight = 1.5,
                NegativeImpactMaxDistanceKm = 0.1,
                PenalizeAbsence = true,
            },
        }));

        var skole = cats.Single(c => c.Id == 1);
        Assert.Equal(8, skole.TotalScoreWeight);
        Assert.Null(skole.DistanceDecayFactorKm);
        Assert.Null(skole.TopNPois);
        Assert.Null(skole.ReferenceAccessibilityA);
        Assert.Equal(0, skole.NoPresentWeight);
        Assert.Null(skole.NegativeImpactMaxDistanceKm);
        Assert.False(skole.PenalizeAbsence);
    }

    [Fact]
    public async Task OverrideJedneKategorijeNeDiraOstale()
    {
        var cats = Categories();

        await CalculateAsync(cats, Request(new()
        {
            [1] = new CategoryTuning { TotalScoreWeight = 40 },
        }));

        Assert.Equal(6, cats.Single(c => c.Id == 2).TotalScoreWeight);
        Assert.Equal(4, cats.Single(c => c.Id == 3).TotalScoreWeight);
    }

    [Fact]
    public async Task PraznaMapaOverrideaNeMijenjaNista()
    {
        // Uobičajeni put (analiza, kupčeva staza) ne šalje override i ne smije
        // platiti ništa za mogućnost koju ne koristi.
        var bez = await CalculateAsync(Categories(), Request());
        var prazno = await CalculateAsync(Categories(), Request(new()));

        Assert.Equal(bez.TotalScore, prazno.TotalScore, 6);
    }

    [Fact]
    public async Task PenalizeAbsenceSeMozePrivremenoUkljuciti()
    {
        // Tržnica nema nijedan POI u zahtjevu. Bez zastavice kategorija ispada
        // iz prosjeka; override ju mora uvesti kao redak s kaznom — upravo ono
        // što se na ekranu za ugađanje isprobava prije spremanja.
        var bez = await CalculateAsync(Categories(), Request());
        Assert.DoesNotContain(bez.Categories, c => c.CategoryId == MarketId);

        var sa = await CalculateAsync(Categories(), Request(new()
        {
            [MarketId] = new CategoryTuning { PenalizeAbsence = true },
        }));

        var redak = sa.Categories.Single(c => c.CategoryId == MarketId);
        Assert.Equal("no_data", redak.Method);
        Assert.True(sa.TotalScore < bez.TotalScore,
            $"uključena kazna mora spustiti total (bez: {bez.TotalScore}, sa: {sa.TotalScore})");
    }
}
