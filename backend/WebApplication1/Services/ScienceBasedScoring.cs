using Core.Infrastructure.Data.Models;

namespace DreamDwell.Services;

/// <summary>
/// Amenity-specific parametri (Walk Score, Hansen gravity, kumulativna mjera).
/// Čitaju se iz DB kolona ili fallback na per-ID dictionary.
/// </summary>
public record AmenityParams(
    double IdealDistanceKm,
    double MaxDistanceKm,
    int SaturationCount,
    string DecayShape = "quadratic",
    bool UseCumulative = false
);

public static class ScienceBasedScoring
{
    /// <summary>
    /// Doseg od 15 minuta hoda u kilometrima (5 km/h × 15 min).
    ///
    /// ISTA BROJKA JE I U <c>backend/Scripts/hex_scores/precompute.py</c>
    /// (<c>FIFTEEN_MIN_REACH_KM</c>). Dva motora računaju istu ocjenu; ako se
    /// razidu, ista adresa dobije dvije ocjene ovisno o tome je li odgovor
    /// došao iz <c>hex_scores</c> ili iz živog izračuna.
    ///
    /// Zračna udaljenost je PRIBLIŽENJE izokrone: izvještaj broji sadržaje
    /// unutar stvarne pješačke izokrone od 15 min, pa se broj i ocjena mogu
    /// razlikovati za sadržaj tik uz granicu. To je prihvaćeno — ocjena se
    /// računa i ondje gdje izokrone nema (hex mreža).
    /// </summary>
    public const double FifteenMinuteWalkReachKm = 1.25;

    // Fallback parametri po categoryId — kalibrirani prema Walk Score
    // i EU mobility literaturi. Koriste se samo ako DB nema
    // DistanceDecayFactorKm / NegativeImpactMaxDistanceKm / TopNPois.
    private static readonly Dictionary<int, AmenityParams> FallbackConfig = new()
    {
        // Javni prijevoz — 400m pješačenje (UITP 2014)
        [19] = new(0.30, 0.80, 3, "quadratic", UseCumulative: true),
        // Škole — OECD: < 1 km idealno, < 2 km prihvatljivo.
        // Saturacija 4, ne 2: dvije obrazovne ustanove BILO KOJE razine bile su
        // prenizak prag za maksimum — vrtić i osnovna škola davali su 10,0/10
        // i za četvrt bez srednje škole i bez fakulteta. Četiri odgovaraju
        // pokrivenosti koja doista zaslužuje najvišu ocjenu.
        [24] = new(0.80, 2.00, 4, "quadratic", UseCumulative: true),
        // Trgovine — Walk Score: grocery ~ 0.4 km
        [2]  = new(0.40, 1.50, 5),
        // Restorani / kafići — visoka saturacija
        [5]  = new(0.50, 1.20, 8),
        // Parkovi — WHO: zelena površina dosežna u 300-500 m
        [15] = new(0.40, 1.00, 3),
        // Zdravstvo (opća) — optimalno < 1.5 km
        [13] = new(0.80, 3.00, 3, "exponential"),
        // Specijalistička medicina / bolnice — veći prag
        [16] = new(2.00, 8.00, 2, "exponential"),
        // Hitne službe — 5 min vožnje ≈ 4 km
        [17] = new(1.50, 5.00, 1, "exponential"),
        // Prirodne opasnosti (negative)
        [20] = new(0.50, 2.00, 1),
        // Prometna buka (negative) — WHO > 65 dB
        [27] = new(0.10, 0.50, 1),
        // Klizišta (negative) — geotehnički rizik do ~500 m
        [34] = new(0.20, 0.80, 1),
        // Zatvori (negative) — hedonic pricing: -3-5% na 1 km
        [31] = new(0.50, 2.00, 1, "exponential"),
    };

    private static readonly AmenityParams DefaultParams =
        new(0.80, 2.00, 5);

    /// <summary>
    /// Gradi AmenityParams iz DB kategorije + fallback dictionary.
    /// DB kolone (DistanceDecayFactorKm, NegativeImpactMaxDistanceKm, TopNPois) imaju prioritet.
    /// </summary>
    /// <param name="walkReachKm">
    /// Kad je zadan (&gt; 0), POZITIVNE kategorije ne gledaju dalje od tog
    /// dosega — ocjena mjeri ono što je u 15 minuta hoda. Negativne kategorije
    /// se NE diraju: opasnost na 2 km i dalje je opasnost, a njihov doseg je
    /// vlastita postavka (<c>NegativeImpactMaxDistanceKm</c>).
    /// </param>
    public static AmenityParams ResolveParams(Categories cat, double? walkReachKm = null)
    {
        var fallback = FallbackConfig.GetValueOrDefault(cat.Id, DefaultParams);

        double idealKm = cat.DistanceDecayFactorKm ?? fallback.IdealDistanceKm;
        double maxKm   = cat.NegativeImpactMaxDistanceKm ?? fallback.MaxDistanceKm;
        int    satN    = cat.TopNPois ?? fallback.SaturationCount;
        string decay   = fallback.DecayShape;
        bool   cumul   = fallback.UseCumulative;

        if (walkReachKm is > 0 && !cat.IsNegative)
        {
            maxKm = Math.Min(maxKm, walkReachKm.Value);
            // Krivulja mora imati prostora između „idealno" i „granica":
            // kategorija s idealom 2 km (bolnice) inače nema pada unutar
            // dosega, pa bi svaki sadržaj u 15 min vrijedio kao da je pod nosom.
            idealKm = Math.Min(idealKm, maxKm * 0.5);
        }

        return new AmenityParams(idealKm, maxKm, satN, decay, cumul);
    }

    // ── Decay ────────────────────────────────────────────────────────────────

    private static double QuadraticDecay(double distKm, double idealKm, double maxKm)
    {
        if (distKm <= idealKm) return 1.0;
        if (distKm >= maxKm)   return 0.0;
        double t = (distKm - idealKm) / (maxKm - idealKm);
        return 1.0 - t * t;
    }

    private static double ExponentialDecay(double distKm, double idealKm, double maxKm)
    {
        if (distKm <= idealKm) return 1.0;
        if (distKm >= maxKm) return 0.0;
        double span = Math.Max(maxKm - idealKm, 1e-9);
        double beta = -Math.Log(0.05) / span;
        return Math.Exp(-beta * (distKm - idealKm));
    }

    private static double GetDecayFactor(double distKm, AmenityParams p) =>
        p.DecayShape == "exponential"
            ? ExponentialDecay(distKm, p.IdealDistanceKm, p.MaxDistanceKm)
            : QuadraticDecay(distKm, p.IdealDistanceKm, p.MaxDistanceKm);

    // ── Diminishing returns (Rosenthal & Strange 2004) ───────────────────────

    private static double DiminishingWeight(int rank, int saturationCount)
    {
        if (rank <= 0) return 0;
        if (rank <= saturationCount) return 1.0;
        double excess = rank - saturationCount;
        return 1.0 / Math.Log(excess + Math.E);
    }

    // ── Cumulative opportunity (El-Geneidy & Levinson 2006) ──────────────────

    /// <summary>
    /// Kumulativna mjera, ali PONDERIRANA UDALJENOŠĆU.
    ///
    /// Prije je glasila <c>min(1, count / saturation)</c> i udaljenost joj je
    /// bila posve svejedna — brojila je koliko ih je unutar praga, ne koliko
    /// su blizu. Za obrazovanje (saturacija 2, prag 1,25 km s dosegom od 15
    /// min) to je značilo da BILO KOJE dvije ustanove u dosegu daju
    /// quality 1,0, dakle ocjenu točno 10,0 — jednako za vrtić na 100 m i za
    /// onaj na 1,2 km. Adresa s vrtićem na 564 m, osnovnom na 771 m i
    /// srednjom na 869 m dobivala je 10,0/10 i to je čitatelju s pravom
    /// izgledalo neistinito. Isti obrazac vrijedio je i za javni prijevoz.
    ///
    /// Sada svaki sadržaj doprinosi svojim <c>decay</c> faktorom. „Dvije škole
    /// pod nosom" i dalje je 10,0; „dvije škole na rubu dosega" je bitno manje.
    /// Saturacija zadržava značenje: koliko sadržaja NA IDEALNOJ UDALJENOSTI
    /// treba za maksimum.
    ///
    /// ⚠ Ista promjena mora postojati u <c>backend/Scripts/hex_scores/precompute.py</c>
    /// (<c>_cumulative_score</c>). Dva motora koja računaju istu ocjenu
    /// različito znače da ista adresa dobije dvije ocjene, ovisno o tome je li
    /// odgovor došao iz <c>hex_scores</c> ili iz živog izračuna.
    /// </summary>
    private static double CumulativeScore(IEnumerable<double> distances, AmenityParams p)
    {
        double reached = distances
            .Where(d => d <= p.MaxDistanceKm)
            .Sum(d => GetDecayFactor(d, p));
        return Math.Clamp(reached / Math.Max(p.SaturationCount, 1), 0.0, 1.0);
    }

    // ── Negativne kategorije ─────────────────────────────────────────────────

    private static double NegativeCategoryQuality(
        List<double> distances, AmenityParams p, bool isNoise = false)
    {
        if (distances.Count == 0) return 1.0;
        double nearest = distances.Min();
        if (nearest >= p.MaxDistanceKm) return 1.0;

        if (isNoise)
        {
            double logDecay = Math.Log10(Math.Max(nearest, 0.01) / p.IdealDistanceKm);
            return Math.Clamp(1.0 + logDecay * 0.4, 0.0, 1.0);
        }

        double factor = GetDecayFactor(nearest, p);
        return 1.0 - factor;
    }

    // ── Score jedne kategorije ───────────────────────────────────────────────

    /// <summary>
    /// Computes category score from distances in kilometers.
    /// Callers need not sort <paramref name="distancesKm"/>; non-cumulative paths sort internally.
    /// </summary>
    /// <param name="walkReachKm">
    /// Doseg od 15 min hoda (km) ili null/0 za staro ponašanje. Kad je zadan,
    /// u ocjenu POZITIVNE kategorije ulaze samo sadržaji unutar dosega —
    /// ostalo je izvan pješačke svakodnevice i ne broji se.
    ///
    /// NAJBLIŽI SADRŽAJ OSTAJE PRAVI: `NearestDistanceKm` se računa iz SVIH
    /// udaljenosti, i kad je sve izvan dosega. Izvještaj tu brojku piše
    /// („nema u 15 min hoda · najbliže 1.70 km") i bez nje bi kategorija
    /// izgledala kao da o njoj ništa ne znamo.
    ///
    /// IZMJERENA ODSUTNOST NIJE IZOSTANAK PODATKA. Kategorija koja IMA sadržaj,
    /// ali sav izvan dosega, pada na dno (ocjena 1,0) — to je nalaz: u 15
    /// minuta hoda toga nema. Ublažena kazna za odsutnost (0,40 →
    /// 4,6) ostaje samo za kategoriju bez ijednog sadržaja u dohvatu, gdje ne
    /// znamo je li prazno zato što nema ili zato što sloj nije upitan.
    ///
    /// Bez te razlike granica DIŽE ocjene: dvije trgovine na 1,5 km daju 3,27
    /// bez granice, a s granicom bi ista kategorija dobila 4,6 jer bi ispala u
    /// granu odsutnosti. Uhvatio test `DosegPjesacenjaSeCitaIzPostavke`.
    /// </param>
    public static ScienceCategoryResult ScoreCategory(
        Categories category,
        List<double> distancesKm,
        double categoryImportance = 1.0,
        double? walkReachKm = null)
    {
        var p = ResolveParams(category, walkReachKm);

        bool reachApplies = walkReachKm is > 0 && !category.IsNegative;
        var scored = reachApplies
            ? distancesKm.Where(d => d <= walkReachKm!.Value).ToList()
            : distancesKm;

        double quality;
        string method;

        if (scored.Count == 0)
        {
            bool measuredOutOfReach = reachApplies && distancesKm.Count > 0;
            if (category.IsNegative)
            {
                quality = 1.0;
            }
            else if (measuredOutOfReach)
            {
                // Znamo da sadržaj postoji i da je izvan 15 min hoda: dno
                // ljestvice (ocjena 1,0). Nijedan pod IZNAD nule ovdje ne
                // valja — sadržaj tik unutar dosega daje kvalitetu ~0,03
                // (ocjena 1,28), pa bi ga pod od 0,05 (1,45) nadmašio i
                // odsutnost bi ispala bolja od slabe prisutnosti.
                quality = 0.0;
            }
            else
            {
                double noPresentWeight = category.NoPresentWeight * categoryImportance;
                double absencePenalty = Math.Clamp(noPresentWeight, 0.0, 1.5);
                quality = Math.Max(0.03, 0.40 - 0.25 * absencePenalty);
            }
            method  = measuredOutOfReach ? "no_data_in_reach" : "no_data";
        }
        else if (category.IsNegative)
        {
            bool isNoise = category.Id == 27;
            quality = NegativeCategoryQuality(scored, p, isNoise);
            method  = "negative_inverse_decay";
        }
        else if (p.UseCumulative)
        {
            quality = CumulativeScore(scored, p);
            method  = "cumulative_opportunity_decayed";
        }
        else
        {
            double accessibilityIndex = 0.0;
            var sorted = scored.OrderBy(d => d).ToList();

            for (int i = 0; i < sorted.Count; i++)
            {
                if (sorted[i] > p.MaxDistanceKm) break;
                double decay = GetDecayFactor(sorted[i], p);
                double dimW  = DiminishingWeight(i + 1, p.SaturationCount);
                accessibilityIndex += decay * dimW;
            }

            double maxPossible = Enumerable.Range(1, p.SaturationCount)
                .Sum(n => DiminishingWeight(n, p.SaturationCount));

            quality = Math.Clamp(accessibilityIndex / Math.Max(maxPossible, 0.01), 0.0, 1.0);
            method  = $"gravity_{p.DecayShape}_diminishing";
        }

        double score = Math.Round(1.0 + quality * 9.0, 2);

        bool negativeImpactApplies = false;
        if (category.IsNegative && distancesKm.Count > 0)
        {
            double nearest = distancesKm.Min();
            negativeImpactApplies =
                category.NegativeImpactMaxDistanceKm is not > 0 ||
                nearest <= category.NegativeImpactMaxDistanceKm!.Value;
        }

        return new ScienceCategoryResult
        {
            CategoryId            = category.Id,
            CategoryName          = CategoryDisplay.GetDisplayName(category),
            Score                 = score,
            Quality               = Math.Round(quality, 4),
            IsNegative            = category.IsNegative,
            NegativeImpactApplies = negativeImpactApplies,
            NearestDistanceKm     = distancesKm.Count > 0 ? Math.Round(distancesKm.Min(), 4) : null,
            Count                 = scored.Count,
            Method                = method,
            // Putuje s retkom kao IncludeInTotals: svaki put do izvještaja
            // (interni /map, kupčev /analiza, dijeljeni link) dobije zastavicu
            // bez zasebnog dohvata kategorija.
            ShowInReport          = category.ShowInReport,
        };
    }

    // ── Total score s penalty cap-om (Rosen 1974 hedonic) ───────────────────

    public static ScienceTotalResult ComputeTotalScore(
        List<ScienceCategoryResult> categoryScores,
        List<Categories> dbCategories,
        IReadOnlyDictionary<int, double>? categoryImportance = null)
    {
        if (categoryScores.Count == 0)
            return new ScienceTotalResult { TotalScore = 5.0 };

        double weightedSum = 0, weightTotal = 0;
        foreach (var s in categoryScores)
        {
            var cat = dbCategories.FirstOrDefault(c => c.Id == s.CategoryId);
            double w = Math.Max(0.1, Math.Abs(cat?.TotalScoreWeight ?? cat?.DefaultWeight ?? 1.0));
            if (categoryImportance != null &&
                categoryImportance.TryGetValue(s.CategoryId, out var multiplier) &&
                multiplier > 0)
            {
                w *= Math.Clamp(multiplier, 0.1, 10.0);
            }
            s.Weight = Math.Round(w, 2);
            // Only categories with IncludeInTotals == true contribute to the total.
            if (s.IncludeInTotals)
            {
                weightedSum += s.Score * w;
                weightTotal += w;
            }
        }

        if (weightTotal > 0)
            foreach (var s in categoryScores)
                s.WeightPercent = s.IncludeInTotals
                    ? Math.Round(s.Weight / weightTotal * 100.0, 1)
                    : 0.0;

        double rawScore = weightTotal > 0 ? weightedSum / weightTotal : 5.0;

        string? penaltyReason = null;
        double  penaltyCap    = 10.0;

        var criticalNeg = categoryScores
            .Where(s => s.IsNegative)
            .ToList();

        foreach (var neg in criticalNeg)
        {
            var cat = dbCategories.FirstOrDefault(c => c.Id == neg.CategoryId);
            double catWeight = Math.Abs(cat?.TotalScoreWeight ?? cat?.DefaultWeight ?? 1.0);
            if (catWeight < 6) continue;

            if (neg.Quality < 0.2 && 5.5 < penaltyCap)
            {
                penaltyCap    = 5.5;
                penaltyReason = $"Kritičan negativni faktor: {neg.CategoryName} " +
                                $"({neg.NearestDistanceKm:F2} km, quality={neg.Quality:F2})";
            }
            else if (neg.Quality < 0.4 && 7.0 < penaltyCap)
            {
                penaltyCap    = 7.0;
                penaltyReason = $"Negativni faktor u blizini: {neg.CategoryName} " +
                                $"({neg.NearestDistanceKm:F2} km)";
            }
        }

        double finalScore = Math.Round(Math.Clamp(Math.Min(rawScore, penaltyCap), 1.0, 10.0), 2);

        return new ScienceTotalResult
        {
            TotalScore     = finalScore,
            PenaltyApplied = penaltyReason,
            Categories     = categoryScores,
        };
    }
}

// ── DTOs ─────────────────────────────────────────────────────────────────────

public class ScienceCategoryResult
{
    public int    CategoryId            { get; init; }
    public string CategoryName          { get; init; } = "";
    public double Score                 { get; init; }
    public double Quality               { get; init; }
    public bool   IsNegative            { get; init; }
    public bool   NegativeImpactApplies { get; init; }
    public double? NearestDistanceKm    { get; init; }
    public int    Count                 { get; set; }
    public string Method                { get; init; } = "";
    public double Weight                { get; set; }
    public double WeightPercent         { get; set; }
    public bool   IncludeInTotals       { get; set; } = true;
    /// <summary>`Categories.ShowInReport` — samo prikaz u izvještaju, ocjenu ne mijenja.</summary>
    public bool   ShowInReport          { get; init; } = true;
}

public class ScienceTotalResult
{
    public double TotalScore                          { get; init; }
    public string? PenaltyApplied                     { get; init; }
    public List<ScienceCategoryResult> Categories     { get; init; } = new();
}
