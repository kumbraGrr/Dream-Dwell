using Microsoft.Extensions.Configuration;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// `appsettings.json` se mora dati pročitati, i ključevi koje kod traži moraju
/// postojati na TOM putu.
///
/// ZAŠTO POSTOJI
/// ─────────────
/// JSON dopušta dva ista ključa, .NET-ov konfiguracijski provider ne — dvostruki
/// `"Scoring"` blok ruši aplikaciju pri POKRETANJU, ne pri buildu. Datoteka je
/// prošla i `json.load` i `dotnet build`, a pala bi tek na produkciji.
///
/// Dokaz da pada: dodaj drugi `"Scoring": { }` blok u `appsettings.json` —
/// `AddJsonFile` baci iznimku i ovaj test pocrveni.
/// </summary>
public class AppSettingsTests
{
    private static string AppSettingsPath()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, "appsettings.json");
            if (File.Exists(candidate)) return candidate;
            dir = dir.Parent;
        }
        throw new FileNotFoundException("appsettings.json nije nađen iznad test assemblyja.");
    }

    private static IConfiguration Load() =>
        new ConfigurationBuilder().AddJsonFile(AppSettingsPath(), optional: false).Build();

    [Fact]
    public void AppSettings_Parses_WithoutDuplicateKeys()
    {
        var cfg = Load();
        // Postojeće postavke iz istog bloka — dokaz da blok nije prepisan.
        Assert.True(cfg.GetValue<bool>("Scoring:ResolveBuildingFootprintWhenMissing"));
        Assert.Equal(300, cfg.GetValue<int>("Scoring:InputCacheSeconds"));
    }

    [Fact]
    public void WalkReach_IsReadableAtTheKeyTheCodeUses()
    {
        // Isti ključ koji čita ScienceScoreCalculator. Zadano je 0 = isključeno:
        // doseg se pali tek uz ponovni izračun hex_scores (v. SCORING_ALGORITHM.md).
        var cfg = Load();
        var reach = cfg.GetValue<double?>("Scoring:WalkReachKm");
        Assert.NotNull(reach);
        Assert.True(reach >= 0);
    }

    [Fact]
    public void HexScoringVersion_IsSet()
    {
        // Doseg pješačenja i hex verzija idu u paru — ako se doseg uključi,
        // ovdje mora stajati verzija izračunata s istim dosegom.
        var cfg = Load();
        Assert.False(string.IsNullOrWhiteSpace(cfg["ClientScoring:HexScoringVersion"]));
    }
}
