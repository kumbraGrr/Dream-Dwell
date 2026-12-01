 namespace Core.Infrastructure.Data.Models;

 public class Categories
{
    public int Id { get; set; }
    public string Name { get; set; } = null!;

    /// <summary>
    /// Optional public label for Details, reports, and scores. When null/empty, <see cref="Name"/> is shown.
    /// </summary>
    public string? UserFriendlyName { get; set; }

    /// <summary>
    /// Free-text grouping label for the Details sidebar / reports (e.g. "Mobility", "Education", "Health").
    /// Categories with the same Section are rendered together under the same header.
    /// Null/empty → rendered under a default "Other" bucket.
    /// </summary>
    public string? Section { get; set; }

    /// <summary>
    /// Configurable semantic tags used by report/grouping logic (e.g.
    /// "walkability-shops", "transport", "education-primary").
    /// Replaces hardcoded keyword fallbacks in report semantics.
    /// </summary>
    public string[]? SemanticTags { get; set; }

    public double DefaultWeight { get; set; }
    public double CountWeight { get; set; }
    public double DistanceWeight { get; set; }
    public double NoPresentWeight { get; set; }
    public bool IsNegative { get; set; }

    /// <summary>Default for polygon configs in this category: only count/show polygons that contain the searched location.</summary>
    public bool OnlyCountWhenContainsLocation { get; set; }

    /// <summary>Optional informational note shown when searched location is inside at least one polygon in this category.</summary>
    public string? NoteWhenContainsLocation { get; set; }

    /// <summary>Optional informational note shown when searched location is outside polygons in this category.</summary>
    public string? NoteWhenNotContainsLocation { get; set; }

    public bool UseAreaScoring { get; set; }

    // Nullable because existing rows may not have this value set.
    public double? MaxExpectedArea { get; set; }

    /// <summary>Distance decay factor in km for exp(-d/L). Per-category: transport ~0.5, shops ~0.8, schools ~1.5.</summary>
    public double? DistanceDecayFactorKm { get; set; }

    /// <summary>
    /// Hard distance cutoff (km): POIs farther than this are ignored for scoring.
    /// Example: 0.1 = 100 m. Null = fall back to the built-in per-category value.
    ///
    /// NAZIV VARA. Unatoč prefiksu „Negative", aktivni bodovatelj čita ovu
    /// kolonu za SVE kategorije — <c>ScienceBasedScoring.ResolveParams</c> uzima
    /// <c>maxKm = NegativeImpactMaxDistanceKm ?? fallback.MaxDistanceKm</c> bez
    /// provjere <see cref="IsNegative"/>. Za pozitivne kategorije to je gornja
    /// granica dometa (dalje od nje sadržaj ne donosi ništa).
    ///
    /// Samo su dva mjesta doista hazard-only i oba sama provjeravaju
    /// <see cref="IsNegative"/>: <c>NegativeImpactApplies</c> u
    /// <c>ScienceBasedScoring</c> i <c>negativeMaxKm</c> u <c>ScoreController</c>.
    /// </summary>
    public double? NegativeImpactMaxDistanceKm { get; set; }

    /// <summary>Saturation for count: 1-exp(-k*count). Default k=0.1.</summary>
    public double? CountSaturationK { get; set; }

    /// <summary>Weight for weighted average of total score. Default = DefaultWeight.</summary>
    public double? TotalScoreWeight { get; set; }

    /// <summary>
    /// How many nearest POIs to consider when scoring this category. Null = API default (e.g. 5).
    /// Negative categories force 1 in code regardless.
    /// </summary>
    public int? TopNPois { get; set; }

    /// <summary>
    /// Reference for accessibility curve steepness (quality = 1 - exp(-accessibilityIndex / refA)).
    /// Null = fallback from <see cref="DefaultWeight"/> / type in ScoreController.
    /// </summary>
    public double? ReferenceAccessibilityA { get; set; }

    /// <summary>
    /// Kad je true, kategorija BEZ ijednog sadržaja u krugu ulazi u ocjenu kao
    /// redak s kaznom iz <see cref="NoPresentWeight"/> (grana „no_data" u
    /// <c>ScienceBasedScoring.ScoreCategory</c>). Kad je false (ZADANO), kategorija
    /// bez sadržaja se i dalje izostavlja — ponašanje kakvo je bilo.
    ///
    /// ZAŠTO POSTOJI (zadaća „odsutna kategorija ne ulazi u ocjenu"): bez ove
    /// zastavice, odsutnost sadržaja IZBAČIVALA je kategoriju iz ponderiranog
    /// prosjeka — pa je lokacija bez tržnice dobivala VIŠU ocjenu od one s
    /// tržnicom, jer je izbacivanje niske ocjene podizalo prosjek. Kazna je
    /// postojala odavno (<c>NoPresentWeight</c>, grana „no_data"), ali filter
    /// korak prije nje nikad nije puštao kategoriju do nje — operater je mogao
    /// mijenjati težinu i ništa se nije događalo.
    ///
    /// ZADANO JE «NE KAŽNJAVAJ» NAMJERNO: uključivanje kazne je proizvodna
    /// odluka („je li nedostatak škole nalaz?"), ne tehnička. Njome se MIJENJA
    /// ukupna ocjena, pa ide vidljivim korakom — po kategoriji, kroz Manager,
    /// a ne globalnim prekidačem.
    ///
    /// Granica vrijedi samo za kategorije čiji je sloj STVARNO upitan
    /// (<c>ScoreCalculationFromDataRequest.QueriedCategoryIds</c>): sloj koji
    /// nije dohvaćen (pao upit) je IZOSTANAK PODATKA, ne nalaz o lokaciji.
    /// </summary>
    public bool PenalizeAbsence { get; set; }

    /// <summary>
    /// Prikazuje li se kategorija u IZVJEŠTAJU (Word, PDF, web) — trake ocjena
    /// u 4.1, „Najjače / Slabije kategorije", prednosti i nedostaci.
    ///
    /// ODLUKA PRIKAZA, NE IZRAČUNA: kategorija i dalje ulazi u ukupnu ocjenu;
    /// skriva se samo iz popisa. Sporedne kategorije (smještaj, turizam,
    /// praonice…) vlasnik je iz svakog izvještaja brisao ručno — popis imena u
    /// kodu ne bi radio za drugi grad, zastavica radi.
    ///
    /// ZADANO TRUE: postojeće i nove kategorije se prikazuju dok ih operater
    /// ne ugasi u Manageru (`backend/Commands/add-category-show-in-report.sql`).
    /// Inicijalizator je u kodu, ne <c>HasDefaultValue</c> u EF-u: s bool
    /// zadanim TRUE EF bi vrijednost FALSE pri unosu preskočio (CLR zadano) i
    /// baza bi upisala TRUE.
    /// </summary>
    public bool ShowInReport { get; set; } = true;
}
