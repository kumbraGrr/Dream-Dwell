using Core.Infrastructure.Data.Models;
using Infrastructure.Data.Repositories;
using System.Reflection;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// `ApplyCategoryUpdate` je jedino mjesto kroz koje operaterova izmjena
/// kategorije dođe do baze. Polje koje se ondje ne prepiše postaje SAMO ZA
/// ČITANJE: GET ga vrati, Manager ga prikaže, spremanje tiho vrati staro
/// stanje — a nitko ne dobije grešku. Tako je `PenalizeAbsence` prošao cijelu
/// implementaciju bodovanja i ostao nespremljiv.
///
/// Zato je glavni test ovdje <see cref="CategoryUpdate_CopiesEveryWritableField"/>,
/// koji se ne oslanja na to da se netko sjeti dopisati novo polje.
/// </summary>
public class ConfigurationRepositoryCategoryTests
{
    /// <summary>
    /// Prolazi kroz SVA javna svojstva modela osim <c>Id</c> i traži da svako
    /// preživi spremanje. Novo polje na `Categories` automatski ulazi u test.
    ///
    /// DOKAZ DA TEST HVATA KVAR: uklanjanjem retka
    /// `existing.PenalizeAbsence = category.PenalizeAbsence;` iz
    /// `ApplyCategoryUpdate` test pada s
    /// „PenalizeAbsence nije prepisan… Expected: True, Actual: False".
    /// Isto vrijedi za bilo koje drugo uklonjeno pridruživanje.
    /// </summary>
    [Fact]
    public void CategoryUpdate_CopiesEveryWritableField()
    {
        var existing = new Categories { Id = 7, Name = "Old" };
        var update = new Categories { Id = 7 };

        var fields = typeof(Categories)
            .GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(p => p.CanRead && p.CanWrite && p.Name != nameof(Categories.Id))
            .ToList();

        // Model bez ijednog polja bi ovaj test učinio praznim i uvijek zelenim.
        Assert.True(fields.Count >= 20, $"Očekivano ≥20 polja, nađeno {fields.Count}.");

        foreach (var p in fields)
            p.SetValue(update, DistinctValueFor(p.PropertyType, p.Name));

        InvokeApply(existing, update);

        foreach (var p in fields)
        {
            Assert.True(
                Equals(p.GetValue(existing), p.GetValue(update))
                    || (p.GetValue(existing) is string[] a
                        && p.GetValue(update) is string[] b
                        && a.SequenceEqual(b)),
                $"{p.Name} nije prepisan u ApplyCategoryUpdate. " +
                $"Expected: {Describe(p.GetValue(update))}, Actual: {Describe(p.GetValue(existing))}");
        }
    }

    /// <summary>
    /// Zastavica kazne za odsutnost mora preživjeti spremanje — bez toga je
    /// cijela implementacija „ocjene odsutnih kategorija" nedostupna operateru.
    ///
    /// DOKAZ: uz uklonjen redak `existing.PenalizeAbsence = …` test pada
    /// (`Assert.True() Failure`), jer `existing` ostaje na zadanom `false`.
    /// </summary>
    [Fact]
    public void CategoryUpdate_PersistsPenalizeAbsence()
    {
        var existing = new Categories { Id = 22, Name = "Marketplaces", PenalizeAbsence = false };
        var update = new Categories { Id = 22, Name = "Marketplaces", PenalizeAbsence = true };

        InvokeApply(existing, update);

        Assert.True(existing.PenalizeAbsence);

        // I natrag — isključivanje mora jednako proći, inače kvačica ide samo
        // u jednom smjeru.
        InvokeApply(existing, new Categories { Id = 22, Name = "Marketplaces", PenalizeAbsence = false });
        Assert.False(existing.PenalizeAbsence);
    }

    /// <summary>
    /// „Prikaži u izvještaju" mora preživjeti spremanje u OBA smjera.
    ///
    /// Treba mu vlastiti test: zadano je TRUE, a
    /// <see cref="CategoryUpdate_CopiesEveryWritableField"/> svakom boolu daje
    /// <c>true</c> — pa bi prošao i bez retka u `ApplyCategoryUpdate`.
    /// DOKAZ: uz uklonjen redak `existing.ShowInReport = …` pada prvi Assert
    /// (`existing` ostaje na zadanom TRUE).
    /// </summary>
    [Fact]
    public void CategoryUpdate_PersistsShowInReport()
    {
        var existing = new Categories { Id = 11, Name = "Accommodation" };
        Assert.True(existing.ShowInReport); // zadano: prikazuje se

        InvokeApply(existing, new Categories { Id = 11, Name = "Accommodation", ShowInReport = false });
        Assert.False(existing.ShowInReport);

        InvokeApply(existing, new Categories { Id = 11, Name = "Accommodation", ShowInReport = true });
        Assert.True(existing.ShowInReport);
    }

    /// <summary>
    /// Zastavica putuje s retkom ocjene — tako je dobiju interni /map, kupčev
    /// /analiza i dijeljeni link bez zasebnog dohvata kategorija. Ocjena se
    /// zbog nje NE mijenja.
    /// </summary>
    [Fact]
    public void ScoreRow_CarriesShowInReport_WithoutChangingTheScore()
    {
        var shown = new Categories { Id = 11, Name = "Accommodation", DefaultWeight = 1 };
        var hidden = new Categories { Id = 11, Name = "Accommodation", DefaultWeight = 1, ShowInReport = false };
        var distances = new List<double> { 0.3, 0.6 };

        var a = DreamDwell.Services.ScienceBasedScoring.ScoreCategory(shown, distances);
        var b = DreamDwell.Services.ScienceBasedScoring.ScoreCategory(hidden, distances);

        Assert.True(a.ShowInReport);
        Assert.False(b.ShowInReport);
        Assert.Equal(a.Score, b.Score);
    }

    /// <summary>
    /// Prije: `existing.NegativeImpactMaxDistanceKm = category.IsNegative ? … : null;`
    /// — vrijednost pozitivne kategorije brisala se pri svakom spremanju.
    ///
    /// To je bilo pogrešno jer `ScienceBasedScoring.ResolveParams` čita tu
    /// kolonu za SVE kategorije kao `maxKm`, bez provjere `IsNegative`. Domet
    /// pozitivne kategorije se dakle nikad nije dao postaviti.
    ///
    /// DOKAZ: vraćanjem starog uvjetnog retka ovaj test pada
    /// („Expected: 0.5, Actual: null").
    ///
    /// Treba mu vlastiti test:
    /// <see cref="CategoryUpdate_CopiesEveryWritableField"/> tu mutaciju NE
    /// hvata, jer ondje svako bool polje dobiva <c>true</c> pa je i
    /// <c>IsNegative</c> true — stari uvjet bi prošao. Provjereno pokretanjem.
    /// </summary>
    [Fact]
    public void CategoryUpdate_KeepsDistanceCutoffForPositiveCategoryToo()
    {
        var existing = new Categories { Id = 7, Name = "Schools" };
        var update = new Categories
        {
            Id = 7,
            Name = "Schools",
            IsNegative = false,
            NegativeImpactMaxDistanceKm = 0.5
        };

        InvokeApply(existing, update);

        Assert.Equal(0.5, existing.NegativeImpactMaxDistanceKm);
    }

    [Fact]
    public void CategoryUpdate_KeepsDistanceCutoffForNegativeCategory()
    {
        var existing = new Categories { Id = 8, Name = "Old" };
        var update = new Categories
        {
            Id = 8,
            Name = "Noise",
            IsNegative = true,
            NegativeImpactMaxDistanceKm = 0.25
        };

        InvokeApply(existing, update);

        Assert.Equal(0.25, existing.NegativeImpactMaxDistanceKm);
    }

    /// <summary>
    /// Prazna vrijednost mora se moći i obrisati. Kad bi se `null` preskakao
    /// („ne diraj ako nije poslano"), operater ne bi mogao maknuti prag koji je
    /// jednom postavio.
    /// </summary>
    [Fact]
    public void CategoryUpdate_ClearsDistanceCutoffWhenSentEmpty()
    {
        var existing = new Categories { Id = 8, Name = "Noise", NegativeImpactMaxDistanceKm = 0.25 };
        var update = new Categories { Id = 8, Name = "Noise", NegativeImpactMaxDistanceKm = null };

        InvokeApply(existing, update);

        Assert.Null(existing.NegativeImpactMaxDistanceKm);
    }

    private static object? DistinctValueFor(Type t, string name)
    {
        var u = Nullable.GetUnderlyingType(t) ?? t;

        if (u == typeof(bool)) return true;
        if (u == typeof(int)) return 3;
        if (u == typeof(double)) return 1.5;
        if (u == typeof(string)) return $"v-{name}";
        if (u == typeof(string[])) return new[] { $"tag-{name}" };

        throw new NotSupportedException(
            $"Test ne zna napraviti vrijednost za {name} ({t}). Dopuni DistinctValueFor.");
    }

    private static string Describe(object? v) =>
        v switch
        {
            null => "null",
            string[] a => "[" + string.Join(", ", a) + "]",
            _ => v.ToString() ?? "null"
        };

    private static void InvokeApply(Categories existing, Categories update)
    {
        var method = typeof(ConfigurationRepository).GetMethod(
            "ApplyCategoryUpdate",
            BindingFlags.Static | BindingFlags.NonPublic);

        Assert.NotNull(method);
        method!.Invoke(null, new object[] { existing, update });
    }
}
