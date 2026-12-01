using System.Globalization;
using System.Text.RegularExpressions;

namespace Core.Infrastructure.External.Routing.TomTom;

/// <summary>
/// Vrijeme polaska za TomTom — ili ZIDNI SAT na ishodištu, ili točan trenutak.
///
/// ŠTO JE BILO KRIVO
/// ─────────────────
/// Izvještaj je tražio „Radni dan · 08:00" i slao <c>2026-09-28T08:00:00</c>,
/// bez zone. Backend je to primao kao <c>DateTimeOffset</c>, a System.Text.Json
/// vremenu bez zone dodijeli zonu SERVERA. Produkcijski kontejner nema
/// postavljenu zonu (UTC), pa je TomTom dobio <c>08:00Z</c> = 10:00 u Zagrebu.
/// Cijela tablica „prometnih prognoza" bila je pomaknuta za dva sata: „jutarnja
/// gužva" je bila 10 h, „popodnevna" 19 h. Na razvojnom računalu (zona Zagreb)
/// sve je izgledalo ispravno — zato greška nije bila vidljiva.
///
/// PRAVILO
/// ───────
/// Zidni sat se NE pretvara. TomTom: „If no time zone offset is provided, the
/// origin point's time zone is assumed." To je upravo značenje „08:00 na
/// adresi koju analiziramo" — za Zagreb, Split ili Beč, ljeti i zimi, bez
/// ijedne postavke zone na serveru. Trenutak sa zonom (<c>…Z</c>, <c>+02:00</c>)
/// prolazi kao točan trenutak.
/// </summary>
public readonly record struct DepartureTime
{
    private static readonly Regex Shape = new(
        @"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,7})?)?(?<zone>Z|[+-]\d{2}:\d{2})?$",
        RegexOptions.CultureInvariant | RegexOptions.Compiled);

    private static readonly string[] LocalFormats =
    {
        "yyyy-MM-ddTHH:mm", "yyyy-MM-ddTHH:mm:ss", "yyyy-MM-ddTHH:mm:ss.FFFFFFF",
    };

    /// <summary>Vrijednost koja ide TomTomu u <c>departAt</c> (RFC 3339).</summary>
    public string Value { get; }

    /// <summary>Je li ovo zidni sat na ishodištu (bez zone).</summary>
    public bool IsLocalWallClock { get; }

    private DepartureTime(string value, bool isLocalWallClock)
    {
        Value = value;
        IsLocalWallClock = isLocalWallClock;
    }

    /// <summary>„U 8 sati na ishodištu" — zona ishodišta je TomTomova briga.</summary>
    public static DepartureTime LocalWallClock(DateTime wallClock) =>
        new(wallClock.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture), true);

    /// <summary>Točan trenutak.</summary>
    public static DepartureTime Instant(DateTimeOffset at) =>
        new(at.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture), false);

    /// <summary>
    /// Iz zahtjeva. Prazno ili <c>now</c> = sada (<c>null</c>). Neispravan oblik
    /// vraća <c>false</c> — pozivatelj odgovara 400, ne šalje TomTomu smeće.
    /// </summary>
    public static bool TryParse(string? raw, out DepartureTime? result)
    {
        result = null;
        var s = raw?.Trim();
        if (string.IsNullOrEmpty(s) || string.Equals(s, "now", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        var match = Shape.Match(s);
        if (!match.Success) return false;

        if (match.Groups["zone"].Success)
        {
            if (!DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.None, out var at)) return false;
            result = Instant(at);
            return true;
        }

        if (!DateTime.TryParseExact(s, LocalFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var local))
        {
            return false;
        }
        result = LocalWallClock(local);
        return true;
    }

    public override string ToString() => Value;
}
