using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace DreamDwell.Auth;

/// <summary>
/// Endpoint smije posluživati kupca samo uz važeću propusnicu
/// (<c>X-Analysis-Id</c>) koja pokriva traženu lokaciju.
///
/// ZAŠTO POSTOJI
/// ─────────────
/// Token sam po sebi nije dovoljan. Bez ovoga bi tko god ima link mogao vući
/// cijene, izokrone i tlocrte za proizvoljne koordinate — neograničeno, bez
/// trošenja kvote i bez ijednog zapisa u evidenciji. Propusnica veže dohvat uz
/// JEDNU plaćenu analizu, jednu lokaciju i kratak rok.
///
/// Interni korisnik (Keycloak JWT) prolazi bez propusnice — on nije kupac,
/// nema kvotu i alat mu mora raditi.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = false)]
public class RequiresAnalysisAttribute : Attribute, IAsyncActionFilter
{
    public const string HeaderName = "X-Analysis-Id";

    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var tokenId = context.HttpContext.User.CustomerTokenId();

        // Nije kupac → nije naš posao.
        if (tokenId == null)
        {
            await next();
            return;
        }

        var services = context.HttpContext.RequestServices;
        var db = services.GetService<DreamDwellContext>();
        var options = services.GetService<IOptions<CustomerAnalysisOptions>>()?.Value
                      ?? new CustomerAnalysisOptions();

        // Kupac bez provjere ne prolazi. Ista logika kao kod brave: tiho
        // propuštanje pri krivoj konfiguraciji znači da sve radi, a ništa nije
        // zaštićeno.
        if (db == null)
        {
            context.Result = Deny(StatusCodes.Status503ServiceUnavailable, "guard_unavailable");
            return;
        }

        var raw = context.HttpContext.Request.Headers[HeaderName].ToString();
        if (!Guid.TryParse(raw, out var analysisId))
        {
            context.Result = Deny(StatusCodes.Status403Forbidden, "analysis_required");
            return;
        }

        var entry = await db.CustomerAnalysisLog
            .AsNoTracking()
            .FirstOrDefaultAsync(
                l => l.AnalysisId == analysisId,
                context.HttpContext.RequestAborted);

        // Nepostojeća i tuđa propusnica daju ISTU poruku — inače bi se moglo
        // ispitivati koji Id-evi postoje.
        if (entry == null || entry.TokenId != tokenId.Value)
        {
            context.Result = Deny(StatusCodes.Status403Forbidden, "analysis_invalid");
            return;
        }

        if (CustomerAnalysisGuard.IsExpired(entry.RequestedAt, DateTime.UtcNow, options.AnalysisTtlMinutes))
        {
            // Odvojena poruka: istekla propusnica NIJE prijevara, nego kupac
            // koji je predugo gledao. Frontend na ovo pokreće novu analizu.
            context.Result = Deny(StatusCodes.Status403Forbidden, "analysis_expired");
            return;
        }

        var (reqLat, reqLon) = CustomerAnalysisGuard.ExtractCoordinates(context.ActionArguments);
        if (!CustomerAnalysisGuard.CoversLocation(
                entry.Latitude, entry.Longitude, reqLat, reqLon, options.MaxDistanceFromAnalysisKm))
        {
            context.Result = Deny(StatusCodes.Status403Forbidden, "analysis_location_mismatch");
            return;
        }

        await next();
    }

    private static ObjectResult Deny(int status, string error) =>
        new(new { error }) { StatusCode = status };
}
