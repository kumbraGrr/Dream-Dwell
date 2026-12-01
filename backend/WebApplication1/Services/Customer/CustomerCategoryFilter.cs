namespace DreamDwell.Services.Customer;

/// <summary>
/// Filtrira POI kategorije po sekciji izvještaja — brava na razini RETKA,
/// ne endpointa.
///
/// ScoreController i ConfigController vraćaju sve kategorije u jednom
/// odgovoru: gašenje cijelog endpointa uzelo bi kupcu i ono što je platio,
/// a otvaranje bi mu dalo i ono što nije. Zato se ovdje odbacuju pojedini
/// retci čija je sekcija isključena za tog pozivatelja.
///
/// Odluka o ocjenama (HANDOFF korak 2): OCJENJUJE SE NAD SVIME, PRIKAZUJE
/// FILTRIRANO. totalLocationScore se računa iz svih kategorija pa isti stan
/// daje istu ocjenu bez obzira na paket; iz odgovora izlaze samo retci
/// ugašenih sekcija.
/// </summary>
public interface ICustomerCategoryFilter
{
    /// <summary>
    /// Vrati samo retke čija je sekcija dopuštena tom pozivatelju.
    /// Interni JWT (<paramref name="customerTokenId"/> == null) dobiva sve.
    /// </summary>
    /// <param name="rows">Retci odgovora prije filtriranja.</param>
    /// <param name="semanticTagsOf">
    /// Semantičke oznake retka (iz <c>Categories.SemanticTags</c>; smije biti
    /// null, i pojedini element smije — jsonb polje ne jamči ništa).
    /// </param>
    Task<List<T>> FilterAsync<T>(
        IEnumerable<T> rows,
        Func<T, string?[]?> semanticTagsOf,
        Guid? customerTokenId,
        CancellationToken ct = default);
}

/// <inheritdoc />
public class CustomerCategoryFilter : ICustomerCategoryFilter
{
    /// <summary>
    /// Semantička oznaka → sekcija izvještaja. ISTE oznake koje frontend već
    /// koristi u <c>src/utils/categoryKeywordMatch.js</c> — nikad nove.
    /// Nepoznata oznaka ili redak bez oznaka → <c>objects_in_reach</c>:
    /// nova kategorija ne procuri kupcu kojem je taj ključ ugašen, a ne nestane
    /// onome kojem nije.
    /// </summary>
    private static readonly Dictionary<string, string> TagToSection =
        new(StringComparer.OrdinalIgnoreCase)
        {
            ["education"] = "education",
            ["walkability-edu"] = "education",
            ["green"] = "parks_greenery",
            ["walkability-parks"] = "parks_greenery",
            ["transport"] = "public_transport",
            ["walkability-transit"] = "public_transport",
        };

    private const string FallbackSection = "objects_in_reach";

    private readonly ICustomerSectionGate _gate;

    public CustomerCategoryFilter(ICustomerSectionGate gate)
    {
        _gate = gate;
    }

    public async Task<List<T>> FilterAsync<T>(
        IEnumerable<T> rows,
        Func<T, string?[]?> semanticTagsOf,
        Guid? customerTokenId,
        CancellationToken ct = default)
    {
        var list = rows?.ToList() ?? new List<T>();
        if (customerTokenId == null) return list; // interni alat vidi sve
        if (list.Count == 0) return list;

        // Jedan batch poziv na gate (keširan 60 s) umjesto poziva po retku.
        var allSections = new HashSet<string>(StringComparer.Ordinal) { FallbackSection };
        foreach (var row in list)
        {
            var s = SectionOf(semanticTagsOf?.Invoke(row));
            if (!FallbackSection.Equals(s, StringComparison.Ordinal)) allSections.Add(s);
        }

        var enabled = await _gate.EnabledKeysAsync(allSections, customerTokenId, ct);

        return list.Where(row =>
        {
            var s = SectionOf(semanticTagsOf?.Invoke(row));
            return enabled.Contains(s);
        }).ToList();
    }

    /// <summary>Poznata oznaka → sekcija; inače <c>objects_in_reach</c>.</summary>
    public static string SectionOf(string?[]? semanticTags)
    {
        if (semanticTags == null) return FallbackSection;
        foreach (var tag in semanticTags)
        {
            if (tag == null) continue;
            if (TagToSection.TryGetValue(tag, out var section)) return section;
        }
        return FallbackSection;
    }
}

