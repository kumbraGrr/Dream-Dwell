using DreamDwell.Auth;
using DreamDwell.Controllers.PlannedProjects;
using DreamDwell.Services.Customer;
using DreamDwell.Services.PlannedProjects;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace DreamDwell.Controllers;

/// <summary>
/// Planirani gradski zahvati u blizini lokacije — za izvještaj (faza D,
/// PLAN-planned-projects.md §8). Samo čitanje, samo PRIHVAĆENI kandidati,
/// ništa ne ulazi u ocjenu.
///
/// ZAŠTO ZASEBAN KONTROLER, A NE AKCIJA U <see cref="PlannedProjectController"/>
/// ──────────────────────────────────────────────────────────────────────────
/// Onaj je Manager API (piše izvore i odluke) i zatvoren je samo za interne
/// korisnike. Ovaj čita i kupčeva stranica `/analiza` kad je sekcija
/// `planned_projects` plaćena — isti obrazac kao <c>BuildingsController</c>:
/// obje sheme, brava po sekciji i propusnica analize (koja ujedno veže
/// `latitude`/`longitude` uz plaćenu adresu). Interni korisnik (Keycloak JWT)
/// prolazi obje brave. Dijeljeni `/report/:id` ovo NE zove: on čita zamrznutu
/// snimku.
/// </summary>
[Route("api/PlannedProject")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
[RequiresSection("planned_projects")]
[RequiresAnalysis]
// Obujam, ne pravo pristupa: jedan poziv po izradi izvještaja (interni) ili
// po modelu analize (kupac). Bez politike bi ovo bila nova rupa na popisu u
// `reportSections.gate.test.js` — a nema razloga da bude.
[EnableRateLimiting(CustomerRateLimit.DataReadsPolicyName)]
public class PlannedProjectReportController : ControllerBase
{
    private readonly IPlannedProjectNearbyService _nearby;

    public PlannedProjectReportController(IPlannedProjectNearbyService nearby)
    {
        _nearby = nearby;
    }

    /// <summary>
    /// Prihvaćeni zahvati unutar radijusa svog izvora
    /// (<c>PlannedProjectSources.ReportRadiusMeters</c>), poredani po udaljenosti.
    /// Prazan popis je legitiman odgovor — blok u izvještaju tada izostaje.
    /// </summary>
    [HttpGet("near")]
    [ProducesResponseType(typeof(List<PlannedProjectNearbyDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<PlannedProjectNearbyDto>>> GetNear(
        [FromQuery] double latitude,
        [FromQuery] double longitude,
        [FromQuery] int limit = PlannedProjectReport.DefaultLimit,
        CancellationToken ct = default)
    {
        if (latitude is < -90 or > 90 || longitude is < -180 or > 180)
            return BadRequest("Invalid latitude or longitude.");

        return Ok(await _nearby.FindNearAsync(latitude, longitude, limit, ct));
    }
}
