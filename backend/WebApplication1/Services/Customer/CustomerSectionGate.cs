using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace DreamDwell.Services.Customer;

/// <summary>
/// Odlučuje smije li pozivatelj vidjeti sadržaj jedne sekcije izvještaja.
///
/// Jedina točka istine za bravu na kupčevoj stranici. Ako se ikad pojavi druga,
/// razići će se — a razlika između dvije brave znači da negdje curi ono što je
/// operater ugasio.
/// </summary>
public interface ICustomerSectionGate
{
    /// <param name="customerTokenId">
    /// <c>null</c> = interni korisnik (Keycloak JWT). Interni uvijek prolazi.
    /// </param>
    Task<bool> IsEnabledAsync(string sectionKey, Guid? customerTokenId, CancellationToken ct = default);

    /// <summary>Svi ključevi koje ovaj pozivatelj smije vidjeti, od zadanog popisa.</summary>
    Task<HashSet<string>> EnabledKeysAsync(
        IEnumerable<string> candidateKeys,
        Guid? customerTokenId,
        CancellationToken ct = default);
}

/// <inheritdoc />
public class CustomerSectionGate : ICustomerSectionGate
{
    /// <summary>
    /// Kratak keš: promjena u Manageru se vidi za najviše minutu, bez restarta,
    /// a baza se ne udara na svaki dohvat podataka. Jedna analiza je desetak
    /// zahtjeva, pa bi bez keša svaki nosio dva SELECT-a.
    /// </summary>
    private static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(60);

    private const string GlobalCacheKey = "customer-gate:global-disabled";
    private const string TokenCacheKeyPrefix = "customer-gate:token:";

    private readonly DreamDwellContext _context;
    private readonly IMemoryCache _cache;

    public CustomerSectionGate(DreamDwellContext context, IMemoryCache cache)
    {
        _context = context;
        _cache = cache;
    }

    public async Task<bool> IsEnabledAsync(
        string sectionKey,
        Guid? customerTokenId,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(sectionKey)) return true;

        // Interni alat mora vidjeti sve. Bez ovog izuzetka Manager sam sebi
        // odsiječe podatke čim operater ugasi sekciju u tabu „Izvještaj".
        if (customerTokenId == null) return true;

        var globallyDisabled = await GlobalDisabledAsync(ct);
        if (globallyDisabled.Contains(sectionKey)) return false;

        var tokenDisabled = await TokenDisabledAsync(customerTokenId.Value, ct);
        return !tokenDisabled.Contains(sectionKey);
    }

    public async Task<HashSet<string>> EnabledKeysAsync(
        IEnumerable<string> candidateKeys,
        Guid? customerTokenId,
        CancellationToken ct = default)
    {
        var keys = candidateKeys?.Where(k => !string.IsNullOrWhiteSpace(k)).ToList() ?? new List<string>();
        if (customerTokenId == null) return keys.ToHashSet(StringComparer.Ordinal);

        var globallyDisabled = await GlobalDisabledAsync(ct);
        var tokenDisabled = await TokenDisabledAsync(customerTokenId.Value, ct);

        return keys
            .Where(k => !globallyDisabled.Contains(k) && !tokenDisabled.Contains(k))
            .ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>
    /// Globalno ugašene sekcije iz <c>ReportSectionSettings</c>.
    /// Ključ kojeg nema u tablici je UKLJUČEN — isto pravilo koje već vrijedi
    /// za DOCX i PDF generatore.
    /// </summary>
    private async Task<HashSet<string>> GlobalDisabledAsync(CancellationToken ct)
    {
        if (_cache.TryGetValue(GlobalCacheKey, out HashSet<string>? cached) && cached != null)
            return cached;

        var disabled = (await _context.ReportSectionSettings
                .AsNoTracking()
                .Where(r => !r.IsEnabled)
                .Select(r => r.SectionKey)
                .ToListAsync(ct))
            .ToHashSet(StringComparer.Ordinal);

        _cache.Set(GlobalCacheKey, disabled, CacheFor);
        return disabled;
    }

    /// <summary>
    /// Suženja zapisana na samom tokenu.
    ///
    /// U bazi se spremaju SAMO zabrane (kontroler odbacuje <c>true</c>), pa se
    /// ovdje ne može dogoditi da netko slučajno pročita override kao dozvolu i
    /// napiše uniju umjesto presjeka. Svejedno se čita samo <c>false</c> —
    /// obrana u dubinu za slučaj da netko upiše redak ručnim SQL-om.
    /// </summary>
    private async Task<HashSet<string>> TokenDisabledAsync(Guid tokenId, CancellationToken ct)
    {
        var cacheKey = TokenCacheKeyPrefix + tokenId;
        if (_cache.TryGetValue(cacheKey, out HashSet<string>? cached) && cached != null)
            return cached;

        var overrides = await _context.CustomerAccessTokens
            .AsNoTracking()
            .Where(t => t.Id == tokenId)
            .Select(t => t.SectionOverride)
            .FirstOrDefaultAsync(ct);

        var disabled = overrides == null
            ? new HashSet<string>(StringComparer.Ordinal)
            : overrides
                .Where(kv => kv.Value == false)
                .Select(kv => kv.Key)
                .ToHashSet(StringComparer.Ordinal);

        _cache.Set(cacheKey, disabled, CacheFor);
        return disabled;
    }
}
