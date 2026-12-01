using Core.Infrastructure.Data.Models;
using Core.Models.Generic;

namespace Core.Configuration;

/// <summary>
/// Odabir redaka koji pripadaju JEDNOJ konfiguraciji unutar njezine tablice.
///
/// ZAŠTO POSTOJI KAO ZASEBNA KLASA
/// ───────────────────────────────
/// Isto pravilo stajalo je prepisano na TRI mjesta — dvaput u
/// <c>ConfigController</c> (točke i poligoni) i jednom u
/// <c>CustomerScoreService</c>. Tri kopije znače da se prikaz i ocjena mogu
/// raziću u tome koji retci pripadaju sloju, a upravo to se i dogodilo.
///
/// KVAR KOJI JE OVO OTKRIO (produkcija, Ilica 100)
/// ───────────────────────────────────────────────
/// Tablica <c>Culture</c> ima 81 redak s urednim, jednoznačnim tipom:
///
///   GALERIJA 31 · MUZEJI I ZBIRKE 31 · KAZALIŠTE 6 · KINEMATOGRAFI 4 ·
///   KNJIŽNICA 4 · KONCERTNA DVORANA 2 · CENTAR ZA KULTURU 3
///
/// Nad njom stoji sedam konfiguracija, svaka nazvana po jednoj od tih
/// vrijednosti. Sve su vraćale **istih 81 redaka**, bajt po bajt. „Koncertna
/// dvorana" je tako imala 81 sadržaj umjesto 2 — otud i ocjena 10,0 i rečenica
/// „Najizrazitija strana je koncertna dvorana" u prodanom izvještaju.
///
/// Uzrok je bio uvjet koji je preskakao filtriranje kad konfiguracija ima
/// <see cref="ConfigurationModel.OverridesGenericFclasses"/>:
///
///   <code>
///   if (TypeValues == null || … || TypeColumn prazan ||
///       entity.OverridesGenericFclasses?.Count > 0)   // ← ovo
///       vrati SVE retke tablice;
///   </code>
///
/// <c>OverridesGenericFclasses</c> znači „ova konfiguracija je mjerodavna za
/// ove fclass vrijednosti u OPĆIM tablicama", pa se te vrijednosti izbacuju
/// drugima (v. <see cref="SuppressClaimed"/>). To je izjava o DRUGIM tablicama.
/// Nikad nije značilo „vrati sve iz moje" — a upravo se tako ponašalo, i bilo je
/// bezopasno samo dok je tablicu koristila jedna konfiguracija.
///
/// PRAVILO SADA: filtar koji je operater postavio se PRIMJENJUJE. Bez
/// postavljenog filtra (nema <c>TypeValues</c> ili nema <c>TypeColumn</c>)
/// vraća se sve — kao i dosad, pa namjenske tablice s jednom konfiguracijom
/// nastavljaju raditi nepromijenjeno.
/// </summary>
public static class ConfigurationPointFilter
{
    /// <summary>
    /// Ima li konfiguracija upotrebljiv filtar po vrsti.
    ///
    /// <c>TypeValues == [null]</c> je „prazno" zapisano kao lista s jednim
    /// nullom — dolazi iz sučelja i mora se čitati kao izostanak filtra, ne kao
    /// filtar koji ne odgovara ničemu.
    /// </summary>
    public static bool HasTypeFilter(ConfigurationModel entity)
    {
        if (entity?.TypeValues == null) return false;
        if (entity.TypeValues.Count == 0) return false;
        if (entity.TypeValues.Count == 1 && entity.TypeValues[0] == null) return false;
        return !string.IsNullOrWhiteSpace(entity.TypeColumn);
    }

    /// <summary>
    /// Retci tablice koji pripadaju ovoj konfiguraciji.
    ///
    /// Usporedba je neosjetljiva na velika i mala slova jer se vrijednosti u
    /// bazi pišu verzalom („KONCERTNA DVORANA"), a u konfiguraciji ih se upisuje
    /// kako se kome čini.
    /// </summary>
    public static List<PointGenericConfigTypedModel> Apply(
        ConfigurationModel entity,
        IEnumerable<PointGenericConfigTypedModel> points)
    {
        var all = points as IList<PointGenericConfigTypedModel> ?? points?.ToList() ?? new List<PointGenericConfigTypedModel>();
        if (!HasTypeFilter(entity)) return all.ToList();

        return all
            .Where(p => entity.TypeValues!.Any(
                tv => string.Equals(tv, p.Type, StringComparison.OrdinalIgnoreCase)))
            .ToList();
    }

    /// <summary>
    /// Izbacivanje redaka koje je preuzela namjenska konfiguracija.
    ///
    /// Ovo je ono što <c>OverridesGenericFclasses</c> STVARNO znači: ako
    /// „Stajališta tramvaja" polažu pravo na fclass <c>tram_stop</c>, onda opća
    /// tablica POI-ja te retke ne smije prikazati drugi put. Odnosi se na tuđe
    /// tablice i nema veze s time koje retke sloj uzima iz svoje.
    /// </summary>
    public static List<PointGenericConfigTypedModel> SuppressClaimed(
        ConfigurationModel entity,
        List<PointGenericConfigTypedModel> points,
        HashSet<string> claimedFclasses)
    {
        if (claimedFclasses == null || claimedFclasses.Count == 0) return points;
        // Konfiguracija koja je i sama mjerodavna ne izbacuje vlastite retke.
        if (entity?.OverridesGenericFclasses?.Count > 0) return points;

        return points
            .Where(p => string.IsNullOrEmpty(p.Type) || !claimedFclasses.Contains(p.Type))
            .ToList();
    }
}
