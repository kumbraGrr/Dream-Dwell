namespace DreamDwell.Services.Customer;

/// <summary>
/// Granice kupčeve analize — konfiguracija, ne kod.
///
/// Sve su ovdje jer se mijenjaju po instalaciji: drugi grad ima drugi radijus,
/// drugi paket drugu kvotu. Vezuje se na sekciju <c>Customer</c> u appsettings.
/// </summary>
public class CustomerAnalysisOptions
{
    public const string SectionName = "Customer";

    /// <summary>Zadani broj analiza po novom tokenu. 0 = neograničeno.</summary>
    public int DefaultMaxAnalyses { get; set; } = 25;

    /// <summary>
    /// Koliko dugo propusnica (<c>X-Analysis-Id</c>) vrijedi.
    ///
    /// Dovoljno za jednu analizu s dohvatom izokrona i tlocrta, prekratko da
    /// posluži kao trajni ključ. Kupac koji želi drugu lokaciju pokreće novu
    /// analizu i troši kvotu — što je i smisao naplate.
    /// </summary>
    public int AnalysisTtlMinutes { get; set; } = 15;

    /// <summary>
    /// Koliko daleko od analizirane točke smiju ići podatkovni pozivi.
    ///
    /// Bez ovoga jedna plaćena analiza postaje ključ za sustavno vučenje
    /// podataka po cijelom gradu. 2 km je namjerno velikodušno — izokrone
    /// automobilom od 15 minuta dosegnu daleko, a lažni alarm bi kupcu razbio
    /// izvještaj usred gledanja.
    /// </summary>
    public double MaxDistanceFromAnalysisKm { get; set; } = 2.0;

    /// <summary>Analiza po satu, po tokenu. Neovisno o ukupnoj kvoti.</summary>
    public int AnalysesPerHour { get; set; } = 30;

    /// <summary>
    /// Koliko odredišta „puta do posla" kupac smije izračunati unutar JEDNE
    /// analize.
    ///
    /// Odredište je jedino mjesto gdje kupac slobodno bira drugu točku na karti,
    /// pa je i jedino mjesto gdje radijus od 2 km ne vrijedi — put do posla ide
    /// preko cijelog grada, u tome je stvar. Zato ograničenje ide na BROJ, ne na
    /// udaljenost: kućna adresa i posao su dvije-tri točke, a tko traži
    /// pedesetu očito ne planira selidbu nego prazni TomTomov kvotni račun.
    /// </summary>
    public int MaxCommuteDestinations { get; set; } = 3;

    /// <summary>
    /// Odredišta na sat, po tokenu. Zaseban brojač od <see cref="AnalysesPerHour"/>.
    ///
    /// 60 = dvostruko od kvote analiza, jer svaka analiza smije nositi do
    /// <see cref="MaxCommuteDestinations"/> odredišta. Namjerno niže od
    /// 30 × 3 = 90: ta gornja granica pretpostavlja da SVAKA analiza iscrpi sva
    /// odredišta, što se u stvarnom korištenju ne događa, a ostavila bi previše
    /// prostora onome tko link zlorabi.
    /// </summary>
    public int CommutesPerHour { get; set; } = 60;

    /// <summary>
    /// Čitanja spodatcima na sat (cijene i slični agregatni endpointi), po tokenu.
    ///
    /// Zašto uopće: agregatni endpointi ne primaju koordinate, pa im propusnica
    /// ne može pribiti lokaciju — bez ograničenja jedna 15-minutna propusnica
    /// može preuzeti cijelostatističku tablicu. Ovo ne zamjenjuje bravu po
    /// sekciji (ona i dalje odlučuje SMIJE LI), samo ograničava obujam.
    /// </summary>
    public int DataReadsPerHour { get; set; } = 240;

    /// <summary>
    /// Prijedlozi adresa na sat, po tokenu.
    ///
    /// 300 zvuči mnogo dok se ne izračuna: uz prigušenje od 300 ms i tri znaka
    /// praga, jedna upisana adresa pošalje 3–6 upita. 300 je dakle oko 50–100
    /// upisanih adresa na sat — više nego što itko odradi rukom, a daleko od
    /// toga da se link isplati kao tuđi geokoder.
    /// </summary>
    public int SuggestionsPerHour { get; set; } = 300;

    /// <summary>
    /// Upiti voznom redu (OTP) na sat, po tokenu.
    ///
    /// 240 = 16 upita po odredištu × 3 odredišta × 5 analiza. Namjerno NIJE
    /// 16 × 3 × <see cref="AnalysesPerHour"/> (= 1440): ta gornja granica
    /// pretpostavlja da svaka analiza iscrpi sva odredišta, što se u stvarnom
    /// korištenju ne događa.
    ///
    /// Prava brava ovdje nije brojka nego <c>RequiresAnalysis</c>: ishodište
    /// (<c>fromLat</c>/<c>fromLon</c>) je pribijeno uz plaćenu adresu, pa ovaj
    /// endpoint ni bez ograničenja ne može postati planer za cijeli grad —
    /// samo planer iz JEDNE adrese. Ovo ograničava obujam, ne pravo.
    /// </summary>
    public int TripPlansPerHour { get; set; } = 240;

    /// <summary>
    /// Termini za koje se traži prometna prognoza (sat u lokalnoj zoni).
    ///
    /// MORA BITI ISTO ŠTO I `OTP_TIME_SLOTS` U `utils/otpSchedules.js`.
    /// Vozni red javnog prijevoza i prognoza za automobil stoje jedan ispod
    /// drugoga u istoj tablici; različiti termini značili bi da kupac uspoređuje
    /// 8 sati tramvajem s 9 sati autom i ne zna zašto se ne poklapaju.
    /// Podudarnost provodi `reportSections.gate.test.js`, jer je popis u dva
    /// jezika i prevodilac je ne može provjeriti.
    /// </summary>
    public string[] TrafficForecastSlots { get; set; } = { "08:00", "16:00", "20:00", "00:00" };

    /// <summary>
    /// Vremenska zona analiziranog područja (IANA), za izbor DATUMA termina
    /// („sljedeći radni dan u 08:00 koji još nije prošao").
    ///
    /// Sat polaska se NE pretvara po ovoj zoni: TomTom dobiva zidni sat i sam
    /// ga tumači u zoni ishodišta (v. <c>DepartureTime</c>). Bez ove postavke
    /// datum se birao po zoni servera — u UTC kontejneru, uz pretvorbu sata,
    /// to je sve prognoze pomaknulo za dva sata. Drugi grad, druga zona.
    /// </summary>
    public string LocalTimeZone { get; set; } = "Europe/Zagreb";

    /// <summary>
    /// Tekst obavijesti „beta verzija" na <c>/analiza</c>. Prikazuje se SAMO na
    /// linkovima kojima je u Manageru uključena kvačica
    /// (<c>CustomerAccessToken.ShowBetaNotice</c>).
    ///
    /// Formulacija je konfiguracija, ne kod: mijenja se bez migracije i bez
    /// rebuilda frontenda, a drugi jezik ili drugo tržište ima drugu. Prazno =
    /// obavijest se ne prikazuje ni kad je kvačica uključena.
    /// </summary>
    public string BetaNoticeText { get; set; } =
        "Ovo je beta verzija alata za analizu lokacije. Podaci i ocjene još se provjeravaju i mogu se mijenjati — bit ćemo zahvalni na svakoj primjedbi.";
}
