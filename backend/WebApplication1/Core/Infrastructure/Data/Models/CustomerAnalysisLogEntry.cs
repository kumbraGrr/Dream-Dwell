namespace Core.Infrastructure.Data.Models;

/// <summary>
/// Zapis jedne pokrenute analize na kupčevoj stranici.
///
/// Dvije uloge, obje nužne:
///
/// 1. <b>Evidencija.</b> Token se može proslijediti dalje — tko ga ima, ima i
///    pristup. Bez zapisa se zloupotreba ne može ni primijetiti ni dokazati.
/// 2. <b>Propusnica.</b> <see cref="AnalysisId"/> se šalje uz svaki podatkovni
///    poziv i veže ga na JEDNU lokaciju i kratak rok. Bez toga jedna plaćena
///    analiza postaje ključ za neograničeno vučenje podataka po cijelom gradu.
///
/// ── OSOBNI PODACI I ROK ČUVANJA (odluka, ne previd) ─────────────────────
/// `ClientIp` + upisana adresa + vrijeme je osobni podatak po GDPR-u, a
/// kombinacija je jača od svakog dijela zasebno: IP uz „tražio Ilica 5 u
/// 14:32" je vrlo blizu identifikaciji osobe. Dok je tablica služila samo
/// evidenciji zloupotrebe, svrha je bila uska. Analitikom (RawQuery/Outcome)
/// svrha se širi, pa je rok čuvanja IP-a ODLUČEN: <b>12 mjeseci</b>, nakon
/// čega `CustomerAnalyticsRetentionJob` IP briše (redak ostaje — analitika
/// bez identifikatora i dalje vrijedi). Rok se mijenja isključivo svjesnom
/// odlukom (konfiguracija `Customer:AnalyticsRetentionMonths`), nikad
/// „dodavanjem stupca". U analitičke poglede IP NE IDE — v. B6 zadaće.
///
/// NIŠTA identifikacijskije od IP-a se NE dodaje: bez User-Agenta, bez
/// kolačića, bez otisa preglednika. Za pitanje „gdje i što ljudi upisuju"
/// ništa od toga ne treba, a svako povećava izloženost.
/// </summary>
public class CustomerAnalysisLogEntry
{
    public long Id { get; set; }

    public Guid TokenId { get; set; }

    /// <summary>Propusnica koju frontend šalje u zaglavlju <c>X-Analysis-Id</c>.</summary>
    public Guid AnalysisId { get; set; }

    /// <summary>
    /// Doslovno ono što je kupac UPISAO, prije geokodiranja („ilica 5 zg").
    /// Analitička vrijednost je baš u ovome: kako ljudi pišu, što geokoder
    /// ne razumije. null kad je analiza pokrenuta koordinatama, ne tekstom.
    /// </summary>
    public string? RawQuery { get; set; }

    /// <summary>
    /// Geokoderom RAZRIJEŠENA adresa („Ilica 5, 10000 Zagreb"); null kad
    /// razrješavanje nije uspjelo — tada se NE izmišlja.
    /// </summary>
    public string? Address { get; set; }

    public double? Latitude { get; set; }

    public double? Longitude { get; set; }

    public DateTime RequestedAt { get; set; } = DateTime.UtcNow;

    public string? ClientIp { get; set; }

    /// <summary>
    /// Ishod pokušaja. Danas ga pišu dva puta: <c>ok</c> i <c>not_found</c>.
    ///
    /// <c>invalid</c> je REZERVIRAN i trenutno ga NITKO NE PIŠE — grana
    /// `invalid_coordinates` u `CustomerAnalysisController` vraća BadRequest
    /// bez zapisa, namjerno: koordinate šalje naš frontend, ne čovjek, pa je
    /// neispravna koordinata naš kvar, a ne pretraga. Zapisivanje bi zamutilo
    /// odgovor na pitanje „što ljudi upisuju". Vrijednost je ovdje da se zna
    /// da nedostajuća grana nije previd — ne traži je u kodu.
    ///
    /// Namjerno tekst, ne bool: treća vrijednost će se pojaviti, a
    /// <c>IsSuccess</c> se tada ne bi dalo proširiti bez migracije.
    /// </summary>
    public string Outcome { get; set; } = "ok";

    /// <summary>
    /// Je li ovaj pokušaj POTROŠIO analizu iz kvote. Neuspjeli pokušaj se
    /// bilježi (Outcome=not_found) ali se NE naplaćuje — bez ovog stupca
    /// „iskoristio 40 analiza" i „40 puta pokušao" bi bili isti zapis.
    /// </summary>
    public bool Charged { get; set; } = true;
}
