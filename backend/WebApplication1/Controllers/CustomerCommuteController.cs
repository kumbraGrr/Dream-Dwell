using System.Globalization;
using System.Text.Json;
using Core.Geo;
using Core.Infrastructure.External.Interface;
using Core.Infrastructure.External.Routing.TomTom;
using DreamDwell.Auth;
using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace DreamDwell.Controllers;

/// <summary>
/// Put do posla za kupca — jedina točka na kojoj kupac smije imenovati drugu
/// lokaciju na karti.
///
/// ZAŠTO ZASEBAN KONTROLER, A NE OTVARANJE `RoutingController`-a
/// ─────────────────────────────────────────────────────────────
/// `RoutingController` prima `List&lt;CoordinateModel&gt; Locations` — dakle i
/// ishodište dolazi iz zahtjeva. `RequiresAnalysis` iz liste ne zna izvući
/// koordinate, pa bi propusnica za jednu adresu vrijedila za rutu bilo gdje u
/// zemlji. TomTom se plaća po pozivu.
///
/// Ovdje je obrnuto: **ishodište se čita iz evidencije analize** i uopće se ne
/// prima izvana. Kupac bira samo ODREDIŠTE, a i njega ograničeno.
///
/// ZAŠTO ODREDIŠTE NIJE OGRANIČENO RADIJUSOM
/// ─────────────────────────────────────────
/// Jer bi to ubilo značajku. Put do posla po definiciji ide preko grada; kad bi
/// odredište moralo biti unutar 2 km od stana, mjerili bismo šetnju do trafike.
/// Zato brava ide na BROJ odredišta po analizi
/// (<see cref="CustomerAnalysisOptions.MaxCommuteDestinations"/>), plus rate
/// limit po tokenu, plus rok propusnice.
///
/// ALI JE OGRANIČENO PODRUČJEM
/// ───────────────────────────
/// Odredište mora biti u području koje pokrivamo (<c>Customer:ServiceArea</c>) —
/// isto pravilo i isti kod kao adresa analize (<see cref="ICustomerAddressResolver"/>).
/// Prijedlog odredišta dolazi iz tog područja; da razrješavanje ima drugo
/// pravilo, prijedlog i rezultat bi opet mogli reći različito.
/// </summary>
[Route("api/customer")]
[ApiController]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
[RequiresSection("commute_jobs")]
[RequiresAnalysis]
public class CustomerCommuteController : ControllerBase
{
    private readonly DreamDwellContext _context;
    private readonly ICustomerAddressResolver _addresses;
    private readonly IRoutingClient _routing;
    private readonly ITomTomRoutingClient _tomTom;
    private readonly IMemoryCache _cache;
    private readonly CustomerAnalysisOptions _options;
    private readonly ICustomerSectionGate _sections;
    private readonly ILogger<CustomerCommuteController> _logger;

    // Brojač odredišta je u IMemoryCache, a check-then-set nije atomaran: dva
    // paralelna zahtjeva uz zadnje mjesto bi oba prošla provjeru. Ovo je
    // jedino mjesto dodira s brojačem, pa jednostavan lock potpuno rješava
    // trku (operacija je nanosekunde, bez IKO-a).
    private static readonly object BudgetLock = new();

    public CustomerCommuteController(
        DreamDwellContext context,
        ICustomerAddressResolver addresses,
        IRoutingClient routing,
        ITomTomRoutingClient tomTom,
        IMemoryCache cache,
        IOptions<CustomerAnalysisOptions> options,
        ICustomerSectionGate sections,
        ILogger<CustomerCommuteController> logger)
    {
        _context = context;
        _addresses = addresses;
        _routing = routing;
        _tomTom = tomTom;
        _cache = cache;
        _options = options.Value;
        _sections = sections;
        _logger = logger;
    }

    public class CommuteRequest
    {
        /// <summary>Adresa odredišta koju je kupac upisao.</summary>
        public string? Destination { get; set; }

        /// <summary>
        /// Kako se odredište zove u izvještaju („Posao", „Škola"). Prazno →
        /// uzima se razriješena adresa.
        /// </summary>
        public string? Label { get; set; }

        /// <summary>
        /// Koordinata odabranog prijedloga. Kad je zadana, odredište se NE
        /// pretražuje ponovno po tekstu: ispis prijedloga („Mano 2, 50, Radnička
        /// cesta, …, Hrvatska") nije upit koji geokoder razumije, pa je kupac za
        /// odredište koje smo mu sami predložili dobivao „nije pronađeno".
        /// </summary>
        ///
        /// Ime je izričito „Destination…": ishodište se NIKAD ne prima izvana
        /// (čita se iz evidencije analize), i golo `Lat`/`Lon` u tijelu ovog
        /// zahtjeva ostavljalo bi sumnju upravo o tome.
        public double? DestinationLat { get; set; }

        public double? DestinationLon { get; set; }
    }

    public class CommuteLeg
    {
        public double? DistanceKm { get; set; }
        public double? TimeMin { get; set; }
    }

    /// <summary>
    /// Vrijeme vožnje u jednom terminu, u oba smjera.
    ///
    /// Zrcalo `otpSchedules` retka za javni prijevoz — ista imena polja
    /// (`dayType`, `time`, minute po smjeru), da model izvještaja obje tablice
    /// čita istim kodom.
    /// </summary>
    public class CarScheduleSlot
    {
        /// <summary>„weekday" ili „weekend" — prevodi ih frontend, kao i za OTP.</summary>
        public string DayType { get; set; } = "";
        public string Time { get; set; } = "";
        public string? Date { get; set; }
        /// <summary>Minute od kuće do odredišta; `null` kad TomTom nije odgovorio.</summary>
        public double? ToDurationMin { get; set; }
        public double? FromDurationMin { get; set; }
    }

    public class CommuteResponse
    {
        public string Label { get; set; } = "";
        public string? ResolvedAddress { get; set; }
        public double Lat { get; set; }
        public double Lon { get; set; }
        public CommuteLeg? Car { get; set; }
        public CommuteLeg? Walk { get; set; }

        /// <summary>Koliko je odredišta još dopušteno unutar ove analize.</summary>
        public int RemainingDestinations { get; set; }

        /// <summary>
        /// Prometne prognoze po dobu dana. `null` kad sekcija `traffic_forecasts`
        /// nije plaćena — razlikuje se od praznog niza, koji bi značio „tražili
        /// smo i nismo dobili".
        /// </summary>
        public List<CarScheduleSlot>? CarSchedules { get; set; }
    }

    [HttpPost("commute")]
    [EnableRateLimiting(CustomerRateLimit.CommutePolicyName)]
    [ProducesResponseType(typeof(CommuteResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<CommuteResponse>> Commute(
        [FromBody] CommuteRequest request,
        CancellationToken ct)
    {
        var hasCoords = request?.DestinationLat != null && request.DestinationLon != null;
        if (request == null || (string.IsNullOrWhiteSpace(request.Destination) && !hasCoords))
            return BadRequest(new { error = "missing_destination" });

        var tokenId = User.CustomerTokenId();

        // ── Ishodište ────────────────────────────────────────────────────────
        // Iz evidencije, ne iz zahtjeva. To je cijela poanta ovog kontrolera.
        var resolved = await ResolveOriginAsync(tokenId, ct);
        if (resolved == null)
            return StatusCode(StatusCodes.Status403Forbidden, new { error = "analysis_required" });

        var (origin, budgetKey) = resolved.Value;

        // ── Odredište ────────────────────────────────────────────────────────
        // Isto pravilo kao pokretanje analize (ICustomerAddressResolver):
        // odabrani prijedlog → njegova koordinata; upisani tekst → ista pretraga
        // kao prijedlozi. Oba prolaze filtar područja koje pokrivamo.
        double destLat, destLon;
        string? destDisplay;
        if (hasCoords)
        {
            destLat = request.DestinationLat!.Value;
            destLon = request.DestinationLon!.Value;
            if (Math.Abs(destLat) > 90 || Math.Abs(destLon) > 180)
                return BadRequest(new { error = "invalid_coordinates" });

            var status = await _addresses.CheckAsync(destLat, destLon, ct);
            if (status == AddressLookupStatus.AreaUnavailable) return DestinationAreaUnavailable();
            if (status == AddressLookupStatus.OutsideArea) return DestinationOutsideArea();
            destDisplay = string.IsNullOrWhiteSpace(request.Destination) ? null : request.Destination.Trim();
        }
        else
        {
            var search = await _addresses.SearchAsync(request.Destination!, ct);
            switch (search.Status)
            {
                case AddressLookupStatus.AreaUnavailable:
                    return DestinationAreaUnavailable();
                case AddressLookupStatus.OutsideArea:
                    return DestinationOutsideArea();
                case AddressLookupStatus.NotFound:
                    return NotFound(new { error = "destination_not_found" });
            }

            var hit = search.Hits[0];
            destLat = hit.Lat;
            destLon = hit.Lon;
            destDisplay = hit.Display;
        }

        // ── Rezervacija mjesta ───────────────────────────────────────────────
        // Tek nakon što je adresa razriješena: promašeno odredište ne troši
        // mjesto. REZERVIRA se atomarno (provjera + potrošnja pod istim lockom),
        // a ako rutiranje potpuno padne, mjesto se vraća dolje — kvar našeg
        // dobavljača se ne naplaćuje.
        //
        // Broji se u memoriji, s rokom propusnice. Restart procesa vraća brojač
        // na nulu — svjesno: propusnica ionako živi minutama, a rate limit po
        // tokenu i kvota analiza ostaju.
        int used;
        lock (BudgetLock)
        {
            used = _cache.TryGetValue<int>(budgetKey, out var stored) ? stored : 0;

            if (used >= _options.MaxCommuteDestinations)
            {
                return StatusCode(StatusCodes.Status429TooManyRequests, new
                {
                    error = "commute_limit",
                    max = _options.MaxCommuteDestinations,
                });
            }

            _cache.Set(budgetKey, used + 1, TimeSpan.FromMinutes(_options.AnalysisTtlMinutes));
        }

        var legs = new List<CoordinateModel>
        {
            new() { Lat = origin.Lat, Lon = origin.Lon },
            new() { Lat = destLat, Lon = destLon },
        };

        // Auto i pješke idu usporedo, ali svaki sam hvata svoju grešku: ruta
        // pješice preko pola županije legitimno ne postoji, a to ne smije
        // pojesti i podatak o vožnji.
        var carTask = SafeCarAsync(legs, ct);
        var walkTask = SafeWalkAsync(legs);
        await Task.WhenAll(carTask, walkTask);

        var car = carTask.Result;
        var walk = walkTask.Result;

        if (car == null && walk == null)
        {
            // Vrati rezervirano mjesto — kupac ne plaća odredište za kvar
            // našeg dobavljača.
            lock (BudgetLock)
            {
                var current = _cache.TryGetValue<int>(budgetKey, out var stored) ? stored : 0;
                _cache.Set(budgetKey, Math.Max(0, current - 1), TimeSpan.FromMinutes(_options.AnalysisTtlMinutes));
            }
            return StatusCode(StatusCodes.Status502BadGateway, new { error = "routing_unavailable" });
        }

        var label = string.IsNullOrWhiteSpace(request.Label)
            ? (destDisplay ?? request.Destination).Trim()
            : request.Label.Trim();

        /* Prometne prognoze po dobu dana (`traffic_forecasts`).

           ZAŠTO NA SERVERU, A NE U PREGLEDNIKU KAO VOZNI RED
           ─────────────────────────────────────────────────
           OTP je naš i plaća se procesorom, pa ga preglednik smije zvati
           šesnaest puta. TomTom se plaća PO POZIVU. Da preglednik zove njega,
           trebao bi novi kupčev endpoint koji prima `departAt` — a takav
           endpoint nema kako biti omeđen brojem odredišta, jer odredište ne
           zna. Ovdje je poziv vezan uz odredište koje je već potrošilo mjesto
           iz `MaxCommuteDestinations`, pa je gornja granica troška poznata
           unaprijed: 3 odredišta × termini × 2 smjera.

           Radi se TEK nakon što je odredište prihvaćeno i naplaćeno mjesto —
           promašena adresa ne troši TomTomov račun. */
        List<CarScheduleSlot>? carSchedules = null;
        if (await _sections.IsEnabledAsync("traffic_forecasts", tokenId, ct))
        {
            carSchedules = await BuildCarSchedulesAsync(origin, (destLat, destLon), ct);
        }

        return Ok(new CommuteResponse
        {
            Label = label,
            ResolvedAddress = destDisplay,
            Lat = destLat,
            Lon = destLon,
            Car = car,
            Walk = walk,
            // `used` je vrijednost PRIJE rezervacije; ovo odredište je već
            // zauzelo mjesto pa preostali broj ide s `used + 1`.
            RemainingDestinations = Math.Max(0, _options.MaxCommuteDestinations - (used + 1)),
            CarSchedules = carSchedules,
        });
    }

    /// <summary>
    /// Prvi BUDUĆI termin te vrste dana u traženi sat — kao ZIDNI SAT na adresi.
    ///
    /// Preslikano iz `dateForSlot` u `utils/otpSchedules.js`, uključujući razlog:
    /// traži se budući termin jer za prošlo vrijeme dobavljač zna vratiti
    /// prazno, a prazan odgovor bi se pročitao kao „nema veze" — što je tvrdnja
    /// o gradu umjesto o satu.
    ///
    /// Vraća vrijeme BEZ zone. Ovdje je stajao <c>DateTimeOffset</c> sa zonom
    /// servera; u produkcijskom (UTC) kontejneru „08:00" je tako postajao 10:00
    /// u Zagrebu. <paramref name="nowLocal"/> je „sada" u zoni adrese
    /// (<see cref="CustomerAnalysisOptions.LocalTimeZone"/>).
    /// </summary>
    internal static DateTime SlotDate(string timeString, bool wantWeekend, DateTime nowLocal)
    {
        var parts = timeString.Split(':');
        if (parts.Length != 2
            || !int.TryParse(parts[0], out var hh)
            || !int.TryParse(parts[1], out var mm))
        {
            return nowLocal;
        }

        var date = new DateTime(nowLocal.Year, nowLocal.Month, nowLocal.Day, hh, mm, 0, DateTimeKind.Unspecified);
        var now = DateTime.SpecifyKind(nowLocal, DateTimeKind.Unspecified);

        static bool IsWeekend(DateTime d) =>
            d.DayOfWeek == DayOfWeek.Saturday || d.DayOfWeek == DayOfWeek.Sunday;

        // Najviše 8 koraka: dovoljno da se dosegne i sljedeći vikend/radni dan.
        for (var guard = 0; guard < 8; guard++)
        {
            if (date > now && IsWeekend(date) == wantWeekend) return date;
            date = date.AddDays(1);
        }
        return date;
    }

    /// <summary>
    /// „Sada" u zoni analizirane adrese — samo za izbor DATUMA termina.
    /// Sam sat ide TomTomu kao zidni sat, pa ga zona servera više ne može
    /// pomaknuti. Nepoznata zona u konfiguraciji = UTC uz upozorenje: tada
    /// najviše promaši datum u ponoćnom satu, ne sat polaska.
    /// </summary>
    private DateTime LocalNow()
    {
        TimeZoneInfo zone;
        try
        {
            zone = TimeZoneInfo.FindSystemTimeZoneById(_options.LocalTimeZone);
        }
        catch (Exception ex) when (ex is TimeZoneNotFoundException or InvalidTimeZoneException or ArgumentException)
        {
            _logger.LogWarning("Nepoznata zona {Zone} (Customer:LocalTimeZone); termine računam po UTC-u", _options.LocalTimeZone);
            zone = TimeZoneInfo.Utc;
        }
        return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, zone);
    }

    /// <summary>
    /// Prognoze za sve termine i oba tipa dana, oba smjera.
    ///
    /// Svaki poziv sam hvata svoju grešku: jedan termin koji padne ne smije
    /// srušiti cijelu tablicu, jer su ostali i dalje točan podatak. Kad
    /// NIJEDAN ne uspije vraća se <c>null</c>, ne prazna lista — tablica puna
    /// crtica izgleda kao tvrdnja o prometu, a znači da dobavljač nije
    /// odgovorio. Ista razlika kao kod voznog reda.
    /// </summary>
    private async Task<List<CarScheduleSlot>?> BuildCarSchedulesAsync(
        (double Lat, double Lon) origin,
        (double Lat, double Lon) destination,
        CancellationToken ct)
    {
        var now = LocalNow();
        var slots = new List<CarScheduleSlot>();

        foreach (var wantWeekend in new[] { false, true })
        {
            foreach (var time in _options.TrafficForecastSlots ?? Array.Empty<string>())
            {
                var at = SlotDate(time, wantWeekend, now);
                var departAt = DepartureTime.LocalWallClock(at);
                var to = await SafeCarMinutesAsync(origin, destination, departAt, ct);
                var from = await SafeCarMinutesAsync(destination, origin, departAt, ct);

                slots.Add(new CarScheduleSlot
                {
                    DayType = wantWeekend ? "weekend" : "weekday",
                    Time = time,
                    Date = at.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    ToDurationMin = to,
                    FromDurationMin = from,
                });
            }
        }

        return slots.Any(s => s.ToDurationMin != null || s.FromDurationMin != null) ? slots : null;
    }

    private async Task<double?> SafeCarMinutesAsync(
        (double Lat, double Lon) from,
        (double Lat, double Lon) to,
        DepartureTime departAt,
        CancellationToken ct)
    {
        try
        {
            var res = await _tomTom.CalculateCarRouteAsync(
                new List<CoordinateModel>
                {
                    new() { Lat = from.Lat, Lon = from.Lon },
                    new() { Lat = to.Lat, Lon = to.Lon },
                },
                departAt,
                ct);
            return res?.TravelTimeMin;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Prometna prognoza za {At} nije izračunata", departAt);
            return null;
        }
    }

    /// <summary>
    /// Ishodište i ključ brojača za ovu propusnicu, ili <c>null</c> ako je nema.
    ///
    /// OVAJ ENDPOINT TRAŽI PROPUSNICU I OD INTERNOG KORISNIKA
    /// ─────────────────────────────────────────────────────
    /// To je iznimka od pravila po kojem <c>RequiresAnalysis</c> internog
    /// korisnika propušta bez provjere. Razlika je u tome što ondje propusnica
    /// samo otvara vrata, a ovdje **nosi jedini podatak o ishodištu** — bez nje
    /// se ruta nema odakle računati. Nema što propustiti.
    ///
    /// Za internog korisnika to nije gubitak: on ima <c>RoutingController</c>,
    /// gdje ishodište šalje sam. Ovaj endpoint postoji zato što kupac to ne
    /// smije.
    /// </summary>
    private async Task<((double Lat, double Lon) Origin, string BudgetKey)?> ResolveOriginAsync(
        Guid? tokenId, CancellationToken ct)
    {
        var raw = Request.Headers[RequiresAnalysisAttribute.HeaderName].ToString();
        if (!Guid.TryParse(raw, out var analysisId)) return null;

        var entry = await _context.CustomerAnalysisLog
            .AsNoTracking()
            .FirstOrDefaultAsync(l => l.AnalysisId == analysisId, ct);

        // `RequiresAnalysis` je postojanje i rok već provjerio; ponavlja se jer
        // ovdje o tom retku ovisi ISHODIŠTE, a ne samo prolaz. Tiho uzeti
        // pogrešnu točku bilo bi gore od odbijanja.
        if (entry == null) return null;
        if (tokenId != null && entry.TokenId != tokenId.Value) return null;
        if (entry.Latitude == null || entry.Longitude == null) return null;

        return ((entry.Latitude.Value, entry.Longitude.Value), $"commute-budget:{analysisId}");
    }

    private async Task<CommuteLeg?> SafeCarAsync(List<CoordinateModel> legs, CancellationToken ct)
    {
        try
        {
            var route = await _tomTom.CalculateCarRouteAsync(legs, null, ct);
            if (route?.DistanceKm == null || route.TravelTimeMin == null) return null;
            return new CommuteLeg { DistanceKm = route.DistanceKm, TimeMin = route.TravelTimeMin };
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "TomTom ruta za kupca nije uspjela");
            return null;
        }
    }

    private async Task<CommuteLeg?> SafeWalkAsync(List<CoordinateModel> legs)
    {
        try
        {
            var route = await _routing.RouteAsync(legs, "pedestrian");
            var summary = route?.Trip?.Summary;
            if (summary == null) return null;
            // Valhalla: `Length` je u kilometrima, `Time` u sekundama.
            return new CommuteLeg { DistanceKm = summary.Length, TimeMin = summary.Time / 60.0 };
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Pješačka ruta za kupca nije uspjela");
            return null;
        }
    }

    /// <summary>
    /// 422: odredište postoji, ali izvan područja koje pokrivamo. Mjesto u budžetu
    /// odredišta se NE troši — rezervacija ide tek nakon razrješenja.
    /// </summary>
    private ObjectResult DestinationOutsideArea() =>
        StatusCode(StatusCodes.Status422UnprocessableEntity, new
        {
            error = "destination_outside_service_area",
            area = _addresses.AreaLabel,
        });

    /// <summary>503: poligoni područja nisu dostupni — naš kvar, ne kupčev.</summary>
    private ObjectResult DestinationAreaUnavailable() =>
        StatusCode(StatusCodes.Status503ServiceUnavailable, new { error = "service_area_unavailable" });
}
