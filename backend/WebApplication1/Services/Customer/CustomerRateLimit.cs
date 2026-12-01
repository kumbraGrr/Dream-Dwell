namespace DreamDwell.Services.Customer;

/// <summary>
/// Ime politike ograničenja brzine za kupčevu analizu.
///
/// Konstanta jer se ime piše na dva mjesta — pri registraciji u
/// <c>Program.cs</c> i u <c>[EnableRateLimiting]</c> na akciji. Tipfeler u
/// jednom od njih ne bi ništa srušio; politika se jednostavno ne bi
/// primijenila, a nitko to ne bi primijetio dok netko ne počne zlorabiti link.
/// </summary>
public static class CustomerRateLimit
{
    public const string PolicyName = "CustomerAnalysis";

    /// <summary>
    /// Zasebna politika za put do posla.
    ///
    /// ZAŠTO NE DIJELI BUDŽET S ANALIZAMA
    /// ──────────────────────────────────
    /// Obje politike dijele isti ključ (Id tokena), pa bi zajednički brojač
    /// značio da odredišta jedu analize. Uz 30 analiza na sat i 3 odredišta po
    /// analizi, kupac koji normalno radi — osam lokacija, po dva-tri odredišta —
    /// probije granicu na 30. i dobije „previše pretraga" usred posla koji je
    /// platio. Ograničenje bi kažnjavalo upravo namjensko korištenje.
    ///
    /// Odredišta zato imaju svoj brojač, jer i štite nešto drugo: analiza troši
    /// našu kvotu i evidentira se, a odredište troši TomTomov račun.
    /// </summary>
    public const string CommutePolicyName = "CustomerCommute";

    /// <summary>
    /// Čitanja spodatcima (cijene i slični agregati). Namjena: koordinate nisu
    /// dio tih zahtjeva pa ih propusnica ne može vezati uz lokaciju — rate limit
    /// je tu ograničiti obujam, ne pravo pristupa (to čini <c>RequiresSection</c>).
    /// </summary>
    /// <summary>
    /// Prijedlozi adresa dok kupac tipka (<c>GET /api/customer/suggest</c>).
    ///
    /// ZAŠTO ZASEBAN BROJAČ
    /// ────────────────────
    /// Zajednički s analizama značio bi da TIPKANJE troši ono što je kupac
    /// platio: nekoliko upisanih adresa i granica od 30 je potrošena prije
    /// prve analize. Obrnuto, dijeliti brojač s odredištima značilo bi da
    /// tražilica jede TomTomov budžet, s kojim nema veze.
    ///
    /// Granica je ipak NIŽA po zahtjevu nego kod ostalih politika u odnosu na
    /// stvarnu upotrebu, jer ovo štiti nešto treće: da link ne postane
    /// besplatan geokodirajući servis. Frontend usto priguši tipkanje i kešira,
    /// pa uredan kupac ovu granicu ne vidi.
    /// </summary>
    public const string SuggestPolicyName = "CustomerSuggest";

    public const string DataReadsPolicyName = "CustomerDataReads";

    /// <summary>
    /// Vozni redovi javnog prijevoza (<c>POST /api/otp2/trip-plan</c>).
    ///
    /// ZAŠTO NE DIJELI BROJAČ S ODREDIŠTIMA
    /// ────────────────────────────────────
    /// Jedno odredište je ŠESNAEST upita OTP-u (2 tipa dana × 4 termina × 2
    /// smjera). Uz <see cref="CustomerAnalysisOptions.MaxCommuteDestinations"/>
    /// = 3 to je 48 upita po analizi. Zajednički brojač sa 60 odredišta na sat
    /// značio bi da jedna jedina analiza s tri odredišta pojede 51 od 60 mjesta
    /// i sljedeća analiza ostane bez ijednog — kupac bi dobio „previše
    /// zahtjeva" usred posla koji je platio.
    ///
    /// Odvojeno je i zato što štite različite stvari: odredišta štite TomTomov
    /// račun (plaća se po pozivu), a ovo vlastiti OTP (plaća se procesorom).
    /// Ne spajati ih ni kad se brojke poklope.
    /// </summary>
    public const string TripPlanPolicyName = "CustomerTripPlan";
}
