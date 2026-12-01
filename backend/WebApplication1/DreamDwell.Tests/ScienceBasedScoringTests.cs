using Core.Infrastructure.Data.Models;
using DreamDwell.Services;
using Xunit;

namespace DreamDwell.Tests;

public class ScienceBasedScoringTests
{
    [Fact]
    public void ComputeTotalScore_AppliesUserCategoryImportanceToWeights()
    {
        var categories = new List<Categories>
        {
            new() { Id = 1, Name = "Schools", TotalScoreWeight = 1 },
            new() { Id = 2, Name = "Noise", TotalScoreWeight = 1 }
        };
        var scores = new List<ScienceCategoryResult>
        {
            new() { CategoryId = 1, CategoryName = "Schools", Score = 10 },
            new() { CategoryId = 2, CategoryName = "Noise", Score = 2 }
        };

        var result = ScienceBasedScoring.ComputeTotalScore(
            scores,
            categories,
            new Dictionary<int, double> { [1] = 3 });

        Assert.Equal(8, result.TotalScore, 3);
        Assert.Equal(3, result.Categories.Single(c => c.CategoryId == 1).Weight, 3);
        Assert.Equal(1, result.Categories.Single(c => c.CategoryId == 2).Weight, 3);
    }

    // ── Doseg od 15 minuta hoda (Scoring:WalkReachKm) ────────────────────────
    //
    // Ocjena mjeri ono što je u pješačkoj svakodnevici. Bez dosega je sadržaj
    // na 2 km i dalje pridonosio ocjeni, pa je „Dućani 10.0 · 639 sadržaja"
    // stajalo uz 149 dućana u tablici od 15 minuta hoda.

    private const double Reach = ScienceBasedScoring.FifteenMinuteWalkReachKm;

    private static Categories Amenity(int id = 900, double noPresentWeight = 0) =>
        new() { Id = id, Name = "Shops", IsNegative = false, NoPresentWeight = noPresentWeight };

    [Fact]
    public void ScoreCategory_WithWalkReach_IgnoresAmenitiesBeyondReach()
    {
        var cat = Amenity();
        var near = new List<double> { 0.2, 0.3, 0.4 };
        var far  = new List<double>(near) { 2.0, 3.5, 6.0 };

        var withoutFar = ScienceBasedScoring.ScoreCategory(cat, near, 1.0, Reach);
        var withFar    = ScienceBasedScoring.ScoreCategory(cat, far, 1.0, Reach);

        // Dokaz da pada: makni clamp u ResolveParams i filtar u ScoreCategory —
        // tri sadržaja izvan dosega tada podignu ocjenu i broj.
        Assert.Equal(withoutFar.Score, withFar.Score);
        Assert.Equal(3, withFar.Count);
    }

    [Fact]
    public void ScoreCategory_WithWalkReach_KeepsTrueNearestForDisplay()
    {
        var cat = Amenity();
        var result = ScienceBasedScoring.ScoreCategory(cat, new List<double> { 1.7, 2.4 }, 1.0, Reach);

        // Izvještaj piše „nema u 15 min hoda · najbliže 1.70 km" — najbliži
        // mora preživjeti i kad je sve izvan dosega.
        Assert.Equal(1.7, result.NearestDistanceKm);
        Assert.Equal(0, result.Count);
        Assert.Equal("no_data_in_reach", result.Method);
    }

    [Fact]
    public void ScoreCategory_AllBeyondReach_FallsToFloor_NotToSoftAbsence()
    {
        var cat = Amenity();
        var everythingFar = ScienceBasedScoring.ScoreCategory(cat, new List<double> { 1.7 }, 1.0, Reach);
        var weakButInside = ScienceBasedScoring.ScoreCategory(cat, new List<double> { 1.2 }, 1.0, Reach);

        // Izmjerena odsutnost ide na dno. Da pada u ublaženu granu odsutnosti
        // (4,6), granica bi DIZALA ocjenu kategorije kojoj je sadržaj tik
        // izvan dosega — bolje nego da ga ima unutar njega.
        Assert.Equal(1.0, everythingFar.Score, 2);
        Assert.True(weakButInside.Score > everythingFar.Score);
    }

    [Fact]
    public void ScoreCategory_WithoutWalkReach_KeepsOldBehaviour()
    {
        // Udaljenosti su namjerno IZMEĐU dosega (1,25 km) i stare granice
        // (2 km): sadržaj na točno 2 km ionako ima težinu 0, pa fikstura s
        // njim ne bi dokazala ništa.
        var cat = Amenity();
        var mixed = new List<double> { 0.2, 1.0, 1.4, 1.7 };

        var legacy = ScienceBasedScoring.ScoreCategory(cat, mixed);
        var capped = ScienceBasedScoring.ScoreCategory(cat, mixed, 1.0, Reach);

        Assert.Equal(4, legacy.Count);
        Assert.Equal(2, capped.Count);
        Assert.True(legacy.Score > capped.Score);
    }

    [Fact]
    public void ScoreCategory_WalkReach_DoesNotTouchNegativeCategories()
    {
        // Obrnuta skala: 10 znači da je opasnost daleko. Klizište na 2 km je i
        // dalje bliže nego nikakvo — doseg pješačenja tu nema što tražiti.
        var risk = new Categories { Id = 34, Name = "Landslides", IsNegative = true, NegativeImpactMaxDistanceKm = 0.8 };
        var distances = new List<double> { 2.0 };

        var legacy = ScienceBasedScoring.ScoreCategory(risk, distances);
        var capped = ScienceBasedScoring.ScoreCategory(risk, distances, 1.0, Reach);

        Assert.Equal(legacy.Score, capped.Score);
        Assert.Equal(legacy.Count, capped.Count);
        Assert.Equal(2.0, capped.NearestDistanceKm);
    }

    [Fact]
    public void ResolveParams_WalkReach_KeepsTighterCategoryConfiguration()
    {
        // Kategorija koju je operater u Manageru postavio strože od dosega
        // ostaje stroža — doseg je gornja granica, ne nova vrijednost.
        var tight = new Categories { Id = 19, Name = "Transit", DistanceDecayFactorKm = 0.3, NegativeImpactMaxDistanceKm = 0.8 };
        var wide  = new Categories { Id = 16, Name = "Hospitals", DistanceDecayFactorKm = 2.0, NegativeImpactMaxDistanceKm = 8.0 };

        var tightP = ScienceBasedScoring.ResolveParams(tight, Reach);
        var wideP  = ScienceBasedScoring.ResolveParams(wide, Reach);

        Assert.Equal(0.8, tightP.MaxDistanceKm, 3);
        Assert.Equal(0.3, tightP.IdealDistanceKm, 3);
        Assert.Equal(Reach, wideP.MaxDistanceKm, 3);
        // Ideal mora ostati ispod granice, inače unutar dosega nema pada.
        Assert.True(wideP.IdealDistanceKm < wideP.MaxDistanceKm);
    }

    // ── Kumulativna mjera mora gledati UDALJENOST ────────────────────────────
    //
    // `CumulativeScore` je glasila `min(1, count / saturation)` i udaljenost joj
    // je bila svejedna. Za obrazovanje (kategorija 24, saturacija 2) to je
    // značilo da bilo koje dvije ustanove u dosegu od 15 minuta daju točno
    // 10,0/10 — jednako za vrtić na 100 m i za onaj na 1,2 km.

    /// <summary>Obrazovanje ide kumulativnom granom (FallbackConfig[24]).</summary>
    private static Categories Education() =>
        new() { Id = 24, Name = "Education", IsNegative = false, NoPresentWeight = 0 };

    [Fact]
    public void ScoreCategory_Cumulative_NearAmenitiesBeatFarOnes()
    {
        var cat = Education();
        var near = new List<double> { 0.2, 0.3, 0.4 };
        var far  = new List<double> { 1.1, 1.15, 1.2 };

        var scoreNear = ScienceBasedScoring.ScoreCategory(cat, near, 1.0, Reach);
        var scoreFar  = ScienceBasedScoring.ScoreCategory(cat, far, 1.0, Reach);

        // Dokaz da pada: vrati `min(1, count / saturation)` — obje liste imaju
        // tri sadržaja, pa bi obje dale isti maksimum.
        Assert.True(scoreNear.Score > scoreFar.Score,
            $"blizu={scoreNear.Score} nije vece od daleko={scoreFar.Score}");
    }

    [Fact]
    public void ScoreCategory_Cumulative_RealAddressNoLongerScoresTen()
    {
        // Ulica Vilima Korajca 37 (Spansko): vrtic 564 m, osnovna 771 m,
        // srednja 869 m. Prije izmjene: tocno 10,0/10.
        var cat = Education();
        var result = ScienceBasedScoring.ScoreCategory(
            cat, new List<double> { 0.564, 0.771, 0.869 }, 1.0, Reach);

        Assert.True(result.Score < 10.0, $"jos uvijek {result.Score}");
        // Ista brojka koju daje i hex motor (_cumulative_score u precompute.py).
        Assert.Equal(7.28, result.Score, 2);
    }

    [Fact]
    public void ScoreCategory_Cumulative_TwoInstitutionsNoLongerMaxOut()
    {
        // Saturacija 24 je podignuta s 2 na 4: vrtic i osnovna skola vise ne
        // znace najvisu ocjenu za cetvrt bez srednje skole i bez fakulteta.
        var p = ScienceBasedScoring.ResolveParams(Education(), Reach);
        Assert.Equal(4, p.SaturationCount);

        var twoOnTop = ScienceBasedScoring.ScoreCategory(
            Education(), new List<double> { 0.05, 0.06 }, 1.0, Reach);
        Assert.True(twoOnTop.Score < 10.0, $"dvije pod nosom i dalje daju {twoOnTop.Score}");
    }
}
