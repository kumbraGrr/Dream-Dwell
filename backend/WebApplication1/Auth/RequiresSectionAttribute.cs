using DreamDwell.Services.Customer;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
// GetService<T>() je ekstenzija; dolazi s Web SDK implicitnim usinzima, ali
// eksplicitno je jeftinije od još jednog kruga prevođenja.
using Microsoft.Extensions.DependencyInjection;

namespace DreamDwell.Auth;

/// <summary>
/// Endpoint nosi sadržaj jedne sekcije izvještaja i vidljiv je kupcu samo ako
/// mu je ta sekcija uključena.
///
/// <code>[RequiresSection("market_prices")]</code>
///
/// Interni korisnik (Keycloak JWT) prolazi uvijek — <see cref="ICustomerSectionGate"/>
/// to rješava, ne ovaj filter.
///
/// ZAŠTO 403, A NE PRAZAN 200
/// ──────────────────────────
/// Prazan odgovor izgleda kao „nema podataka za ovu lokaciju", što je nešto
/// sasvim drugo od „ovo nisi platio". Frontend na `section_disabled` tiho
/// izostavi sekciju; na prazan rezultat bi ispisao „nema podataka", a to bi
/// bila laž o lokaciji.
/// </summary>
/// <remarks>
/// VIŠE KLJUČEVA = ILI, i zato <c>AllowMultiple = false</c>.
///
/// OTP kontroler nosi i javni prijevoz i put do posla. Da je atribut ponovljiv,
/// netko bi napisao dva atributa jedan ispod drugoga — a dva filtera znače I:
/// gašenje `commute_jobs` ubilo bi i javni prijevoz, iako ga je kupac platio.
/// Zato se ključevi predaju jednom atributu i prolaz je dovoljan po BILO KOJEM:
///
/// <code>[RequiresSection("public_transport", "commute_jobs")]</code>
/// </remarks>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = false)]
public class RequiresSectionAttribute : Attribute, IAsyncActionFilter
{
    private readonly string[] _sectionKeys;

    public RequiresSectionAttribute(params string[] sectionKeys)
    {
        _sectionKeys = sectionKeys?.Where(k => !string.IsNullOrWhiteSpace(k)).ToArray()
                       ?? Array.Empty<string>();
    }

    /// <summary>Ključevi koje ovaj endpoint traži — za dijagnostiku i testove.</summary>
    public IReadOnlyList<string> SectionKeys => _sectionKeys;

    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var gate = context.HttpContext.RequestServices.GetService<ICustomerSectionGate>();

        // Bez registrirane brave NE puštamo dalje ako je pozivatelj kupac.
        // Tiho propuštanje pri krivoj konfiguraciji je najgori mogući ishod:
        // sve bi radilo, a ništa ne bi bilo zaštićeno.
        var tokenId = context.HttpContext.User.CustomerTokenId();
        if (gate == null)
        {
            // Kupac bez brave ne prolazi: tiho propuštanje pri krivoj
            // konfiguraciji je najgori ishod — sve radi, ništa nije zaštićeno.
            if (tokenId != null)
            {
                context.Result = new ObjectResult(new { error = "gate_unavailable" })
                {
                    StatusCode = StatusCodes.Status503ServiceUnavailable,
                };
                return;
            }

            // Interni korisnik prolazi. Bez ovog `next()` akcija se nikad ne bi
            // izvršila i endpoint bi vraćao prazan 200 — kvar koji izgleda kao
            // „nema podataka".
            await next();
            return;
        }

        // Atribut bez ključeva ne gata ništa — bolje propustiti nego tiho
        // zaključati endpoint zbog prazne zagrade.
        if (_sectionKeys.Length == 0)
        {
            await next();
            return;
        }

        var allowed = await gate.EnabledKeysAsync(
            _sectionKeys, tokenId, context.HttpContext.RequestAborted);

        if (allowed.Count == 0)
        {
            context.Result = new ObjectResult(new
            {
                error = "section_disabled",
                // Prvi ključ je dovoljan frontendu da zna koju sekciju izostaviti.
                sectionKey = _sectionKeys[0],
                sectionKeys = _sectionKeys,
            })
            {
                StatusCode = StatusCodes.Status403Forbidden,
            };
            return;
        }

        await next();
    }
}
