using DreamDwell.Auth;
using DreamDwell.Services.Customer;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Caching.Memory;

namespace DreamDwell.Controllers;

/// <summary>
/// Prijedlozi adresa dok kupac tipka — za obje tražilice na `/analiza`
/// (adresa analize i odredište putovanja).
///
/// ZAŠTO ZASEBAN ENDPOINT, A NE `GeocodingController`
/// ──────────────────────────────────────────────────
/// `GeocodingController` je `[Authorize]` bez kupčeve sheme — dakle traži
/// Keycloak račun, kojeg kupac nema. Njegova vjerodajnica je token u linku.
/// Otvoriti postojeći kontroler kupčevoj shemi značilo bi otvoriti i
/// `raw-reverse` i ostalo što je ondje; ovdje je izložen SAMO prijedlog imena.
///
/// ⚠ PRIJEDLOG MORA BITI ANALIZABILAN
/// ──────────────────────────────────
/// Kupac je dobivao prijedlog, kliknuo „Analiziraj" i čitao „Adresu nismo
/// pronašli". Sada su prijedlozi, analiza i odredište ISTA pretraga
/// (<see cref="ICustomerAddressResolver"/>), s istim filtrom područja, a odabrani
/// prijedlog analizira se po svojoj koordinati. Prijedlog izvan područja koje
/// pokrivamo ne nudi se uopće — analiza bi ga ionako odbila.
///
/// ⚠ ZAŠTO OVO NIJE „SAMO PROXY NA NOMINATIM"
/// ──────────────────────────────────────────
/// Endpoint koji na tuđi zahtjev zove vanjski geokoder je, ako se ne pripazi,
/// besplatan geokodirajući servis za svakoga tko ima link. Zato:
///
///  • <b>vlastiti rate limit po tokenu</b> (<see cref="CustomerRateLimit.SuggestPolicyName"/>) —
///    ne dijeli brojač s analizama, jer bi inače tipkanje trošilo ono što je
///    kupac platio; ali ima svoju, znatno nižu granicu;
///  • <b>keš</b> — isti upit u kratkom roku ne ide dvaput van. Kod tipkanja se
///    prefiksi ponavljaju („Ili", „Ilic", „Ilica") pa keš hvata i povratak
///    brisanjem znaka;
///  • <b>minimalna duljina</b> — tri znaka. Ispod toga rezultat je ionako
///    besmislen, a upit bi išao na svako slovo;
///  • <b>gornja granica broja prijedloga</b> — pet. Popis koji ne stane na
///    ekran nitko ne čita, a odgovor je manji.
///
/// ⚠ PRIJEDLOG NE TROŠI ANALIZU. Namjerno NEMA `[RequiresAnalysis]`:
/// propusnica se izdaje tek kad kupac pokrene analizu, a prijedlozi mu trebaju
/// PRIJE toga. Naplata i evidencija ostaju gdje jesu — u
/// `CustomerAnalysisController.Start`.
///
/// Nema ni `[RequiresSection]`: tražilica adrese je ulaz u proizvod, a ne
/// sekcija izvještaja. Kupac koji ne vidi nijednu sekciju svejedno mora moći
/// upisati adresu.
/// </summary>
[Route("api/customer")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
[EnableRateLimiting(CustomerRateLimit.SuggestPolicyName)]
public class CustomerSuggestController : ControllerBase
{
    /// <summary>Ispod ovoga se ne pita geokoder — rezultat bi ionako bio šum.</summary>
    public const int MinQueryLength = 3;

    /// <summary>Popis dulji od ovoga nitko ne čita.</summary>
    public const int MaxResults = 5;

    /// <summary>
    /// Dulji upit nije pretraga nego zalijepljen tekst (v. nalaz iz scrapera:
    /// polovica stvarnih upita bila je oglasni tekst, ne adresa). Skraćuje se,
    /// ne odbija — kupcu koji je zalijepio cijeli oglas svejedno vrijedi
    /// pokušati s početkom.
    /// </summary>
    public const int MaxQueryLength = 120;

    private static readonly TimeSpan CacheFor = TimeSpan.FromMinutes(10);

    private readonly ICustomerAddressResolver _addresses;
    private readonly IMemoryCache _cache;
    private readonly ILogger<CustomerSuggestController> _logger;

    public CustomerSuggestController(
        ICustomerAddressResolver addresses,
        IMemoryCache cache,
        ILogger<CustomerSuggestController> logger)
    {
        _addresses = addresses;
        _cache = cache;
        _logger = logger;
    }

    /// <summary>Jedan prijedlog: ime za prikaz i koordinata.</summary>
    public sealed record AddressSuggestion(string Label, double Lat, double Lon);

    /// <summary>
    /// GET /api/customer/suggest?q=ilica
    ///
    /// Prazan popis je uredan odgovor (200), ne greška: „nema prijedloga" je
    /// normalno stanje tražilice i ne smije se kupcu prikazati kao kvar.
    /// </summary>
    [HttpGet("suggest")]
    [ProducesResponseType(typeof(IReadOnlyList<AddressSuggestion>), StatusCodes.Status200OK)]
    public async Task<ActionResult<IReadOnlyList<AddressSuggestion>>> Suggest(
        [FromQuery] string? q,
        CancellationToken ct = default)
    {
        var query = (q ?? string.Empty).Trim();
        if (query.Length > MaxQueryLength) query = query[..MaxQueryLength];

        if (query.Length < MinQueryLength)
            return Ok(Array.Empty<AddressSuggestion>());

        // Ključ keša je normaliziran, da se „Ilica 5" i „ilica  5" ne pitaju
        // dvaput. Ne ulazi Id tokena: prijedlozi za istu adresu isti su za sve,
        // pa bi ključ po tokenu samo umnožio pozive prema geokoderu. Ni sam
        // upit se ne veže uz kupca — ovdje se ništa ne evidentira.
        var cacheKey = "customer-suggest:" + string.Join(' ',
            query.ToLowerInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries));

        if (_cache.TryGetValue(cacheKey, out IReadOnlyList<AddressSuggestion>? cached) && cached != null)
            return Ok(cached);

        var search = await _addresses.SearchAsync(query, ct);
        if (search.Status == AddressLookupStatus.AreaUnavailable)
        {
            // Naš kvar (poligoni područja). Prijedlog bez područja bio bi obećanje
            // koje analiza ne može ispuniti — radije nijedan. Tražilica i dalje
            // radi rukom, a analiza će vratiti isti razlog.
            _logger.LogError("Prijedlozi adresa isključeni: područje usluge nije dostupno");
            return Ok(Array.Empty<AddressSuggestion>());
        }

        var results = ToSuggestions(search.Hits);

        // Promašaj se NE kešira: ako je geokoder bio nedostupan, prazan popis bi
        // ostao zaključan idućih deset minuta i za upite koji imaju odgovor.
        if (results.Count > 0)
            _cache.Set(cacheKey, results, CacheFor);

        return Ok(results);
    }

    /// <summary>
    /// Pogoci UNUTAR područja → najviše <see cref="MaxResults"/> prijedloga.
    /// Rezanje ide TEK OVDJE, nakon filtra područja (v. <c>CustomerAddressResolver.Parse</c>).
    /// </summary>
    internal static IReadOnlyList<AddressSuggestion> ToSuggestions(IReadOnlyList<AddressHit> hits)
    {
        var list = new List<AddressSuggestion>(MaxResults);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var hit in hits)
        {
            if (list.Count >= MaxResults) break;
            if (string.IsNullOrWhiteSpace(hit.Display)) continue;

            // Isti ispis zna doći dvaput (dva OSM objekta na istoj adresi).
            // Dva identična retka u padajućem popisu izgledaju kao kvar.
            if (!seen.Add(hit.Display)) continue;

            list.Add(new AddressSuggestion(hit.Display, hit.Lat, hit.Lon));
        }

        return list;
    }
}
