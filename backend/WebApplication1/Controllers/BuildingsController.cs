using Business.Services.Geom;
using Core.Models;
using Infrastructure.Data.Database;
using Infrastructure.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;
using DreamDwell.Auth;
using DreamDwell.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
// Tlocrti zgrada hrane 3D scenu sa sjenama.
[RequiresSection("map_3d")]
[RequiresAnalysis]
public class BuildingsController : ControllerBase
{
    private readonly DreamDwellContext _context;
    private readonly BuildingSunExposureReader _sunExposureReader;
    // Isti upit hrani i sastavljanje ulaza u ocjenu; v. IBuildingFootprintResolver.
    private readonly IBuildingFootprintResolver _footprintResolver;

    public BuildingsController(
        DreamDwellContext context,
        BuildingSunExposureReader sunExposureReader,
        IBuildingFootprintResolver footprintResolver)
    {
        _context = context;
        _sunExposureReader = sunExposureReader;
        _footprintResolver = footprintResolver;
    }

    /// <summary>
    /// Finds the smallest building footprint (by area) that contains the given WGS84 point
    /// and returns it as WGS84 geometry for display on the map. Optionally merges sun-exposure
    /// properties from a precomputed GeoJSON file (see Shadows:PrecomputedBuildingsJsonPath).
    /// </summary>
    [HttpGet("at-location")]
    [ProducesResponseType(typeof(BuildingAtLocationResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<BuildingAtLocationResponse>> GetAtLocation(
        [FromQuery] double latitude,
        [FromQuery] double longitude,
        CancellationToken cancellationToken)
    {
        if (latitude is < -90 or > 90 || longitude is < -180 or > 180)
            return BadRequest("Invalid latitude or longitude.");

        // Upit živi u resolveru jer ga dijeli sa sastavljačem ulaza u ocjenu —
        // dvije kopije značile bi da karta i ocjena mogu odabrati različitu
        // zgradu za istu točku.
        var building = await _footprintResolver
            .FindSmallestContainingAsync(latitude, longitude, cancellationToken);

        var sun = _sunExposureReader.TryGetSunExposure(longitude, latitude);

        if (building == null)
        {
            return Ok(new BuildingAtLocationResponse
            {
                Building = null,
                SunExposure = sun
            });
        }

        var wgsGeom = TransformService.TransformHTRS96ToWgs84(building.Geom);

        return Ok(new BuildingAtLocationResponse
        {
            Building = new BuildingAtLocationDto
            {
                Id1 = building.Id1,
                Name = building.Name,
                OsmId = building.OsmId,
                Fclass = building.Fclass,
                Type = building.Type,
                Geometry = wgsGeom
            },
            SunExposure = sun
        });
    }

    /// <summary>
    /// Građevine čiji se footprint nalazi unutar zadanog radijusa (metara) od WGS84 točke.
    /// Za odabir nakon geokodiranja adrese (npr. 200 m).
    /// </summary>
    [HttpGet("near")]
    [ProducesResponseType(typeof(List<BuildingNearDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<BuildingNearDto>>> GetNear(
        [FromQuery] double latitude,
        [FromQuery] double longitude,
        [FromQuery] int radiusMeters = 200,
        [FromQuery] int limit = 40,
        CancellationToken cancellationToken = default)
    {
        if (latitude is < -90 or > 90 || longitude is < -180 or > 180)
            return BadRequest("Invalid latitude or longitude.");

        var r = Math.Clamp(radiusMeters, 10, 500);
        var cap = Math.Clamp(limit, 1, 80);

        var wgsPoint = new Point(longitude, latitude) { SRID = 4326 };
        var htrsPoint = TransformService.TransformWgs84ToHTRS96(wgsPoint);
        var disk = TransformService.CreateCircleHtrs96(longitude, latitude, r);

        var candidates = await _context.Buildings
            .AsNoTracking()
            .Where(b => b.Geom.Intersects(disk))
            .OrderBy(b => b.Geom.Distance(htrsPoint))
            .Take(cap)
            .ToListAsync(cancellationToken);

        var list = new List<BuildingNearDto>(candidates.Count);
        foreach (var b in candidates)
        {
            var dist = b.Geom.Distance(htrsPoint);
            var ctr = b.Geom.Centroid;
            var wgsCtr = TransformService.TransformHTRS96ToWgs84(ctr);
            var wgsGeom = TransformService.TransformHTRS96ToWgs84(b.Geom);
            list.Add(new BuildingNearDto
            {
                Id1 = b.Id1,
                Name = b.Name,
                OsmId = b.OsmId,
                Fclass = b.Fclass,
                Type = b.Type,
                DistanceMeters = dist,
                CentroidLat = wgsCtr.Y,
                CentroidLon = wgsCtr.X,
                Geometry = wgsGeom,
            });
        }

        return Ok(list);
    }

    /// <summary>
    /// Građevine S VISINOM u krugu oko točke — ulaz u 3D scenu sa sjenama.
    ///
    /// ZAŠTO ZASEBNA AKCIJA, A NE PROŠIRENJE `near`
    /// ────────────────────────────────────────────
    /// `near` čita tablicu `Buildings` (OSM izvoz, bez visina) i služi odabiru
    /// zgrade nakon geokodiranja. Ovo čita `BuildingHeights` (DGU snimanje) i
    /// služi crtanju scene. Dvije tablice, dva pitanja — spajanje u jednu
    /// akciju značilo bi zastavicu koja mijenja i izvor i oblik odgovora.
    ///
    /// PRAZAN ODGOVOR JE LEGITIMAN ISHOD, NE KVAR
    /// ──────────────────────────────────────────
    /// DGU pokriva Zagreb, a proizvod se ne zove Zagreb. Adresa izvan
    /// pokrivenog područja vraća prazan niz i 200 — frontend tada pada na
    /// OpenStreetMap (`utils/buildingSources.js`). Vraćanje 404 ili greške
    /// značilo bi da se rezerva pokreće i kad je odgovor točan.
    ///
    /// Prava se NE provjeravaju ovdje: kontroler već nosi
    /// `[RequiresSection("map_3d")]` i `[RequiresAnalysis]`. Druga brava na
    /// istom mjestu je druga brava koja se može raziću.
    /// </summary>
    [HttpGet("heights-near")]
    [ProducesResponseType(typeof(List<BuildingHeightNearDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<BuildingHeightNearDto>>> GetHeightsNear(
        [FromQuery] double latitude,
        [FromQuery] double longitude,
        [FromQuery] int radiusMeters = 250,
        [FromQuery] int limit = 400,
        CancellationToken cancellationToken = default)
    {
        if (latitude is < -90 or > 90 || longitude is < -180 or > 180)
            return BadRequest("Invalid latitude or longitude.");

        // Iste granice kao `near`. Gornja je zbog troška crtanja, ne baze:
        // scena ionako reže na `SCENE_DEFAULTS.maxBuildings`.
        var r = Math.Clamp(radiusMeters, 10, 600);
        var cap = Math.Clamp(limit, 1, 800);

        var wgsPoint = new Point(longitude, latitude) { SRID = 4326 };
        var htrsPoint = TransformService.TransformWgs84ToHTRS96(wgsPoint);
        // Isti krug i isti `Intersects` kao `GetNear` — dvije verzije upita
        // „što je u krugu" znače da dvije akcije znaju ne naći istu zgradu.
        var disk = TransformService.CreateCircleHtrs96(longitude, latitude, r);

        var candidates = await _context.BuildingHeights
            .AsNoTracking()
            .Where(b => b.Geom.Intersects(disk))
            .OrderBy(b => b.Geom.Distance(htrsPoint))
            .Take(cap)
            .ToListAsync(cancellationToken);

        var list = new List<BuildingHeightNearDto>(candidates.Count);
        foreach (var b in candidates)
        {
            // Vanjski prsten NAJVEĆEG dijela. MultiPolygon je ovdje rijedak
            // (nastaje kad ST_MakeValid razdvoji samopresjek), a scena crta
            // jedan blok po građevini — uzeti prvi dio umjesto najvećeg značilo
            // bi da katkad ekstrudiramo ostatak umjesto zgrade.
            Polygon? largest = null;
            for (var i = 0; i < b.Geom.NumGeometries; i++)
            {
                if (b.Geom.GetGeometryN(i) is not Polygon p) continue;
                if (largest == null || p.Area > largest.Area) largest = p;
            }
            if (largest == null) continue;

            // Pretvorba ide kroz postojeći `TransformHTRS96ToWgs84(Polygon)` —
            // isti (predmemorirani) transform koji rabi ostatak aplikacije.
            var wgsPolygon = TransformService.TransformHTRS96ToWgs84(largest);
            var wgsRing = wgsPolygon.ExteriorRing.Coordinates
                .Select(c => new[] { c.X, c.Y })
                .ToList();
            // Prsten mora biti zatvoren i imati barem tri različite točke —
            // isti uvjet koji `elementToBuilding` primjenjuje na OSM podatke.
            if (wgsRing.Count < 4) continue;

            var ctr = b.Geom.Centroid;
            var wgsCtr = TransformService.TransformHTRS96ToWgs84(ctr);

            list.Add(new BuildingHeightNearDto
            {
                Id = b.Id,
                Ring = wgsRing,
                Height = b.ZDelta,
                BaseElevationM = b.ZMin,
                // Iz geometrije, NE iz `s_area` — v. zaglavlje entiteta.
                AreaM2 = largest.Area,
                CLat = wgsCtr.Y,
                CLon = wgsCtr.X,
                DistM = b.Geom.Distance(htrsPoint),
                HeightIsEstimated = false,
            });
        }

        return Ok(list);
    }
}
