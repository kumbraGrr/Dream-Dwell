using System.Globalization;
using Microsoft.Extensions.Configuration;

namespace DreamDwell.Tests;

/// <summary>
/// Postavke ocjenjivanja za testove (<c>Scoring:WalkReachKm</c>).
///
/// <see cref="Off"/> je ono što ima i produkcija dok se prekidač ne uključi —
/// testovi koji ne govore o dosegu pješačenja moraju ići kroz njega, inače bi
/// prva promjena zadane vrijednosti tiho promijenila njihova očekivanja.
/// </summary>
internal static class ScoringTestConfig
{
    public static IConfiguration Off() => new ConfigurationBuilder().Build();

    public static IConfiguration WalkReach(double km) => new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Scoring:WalkReachKm"] = km.ToString(CultureInfo.InvariantCulture),
        })
        .Build();
}
