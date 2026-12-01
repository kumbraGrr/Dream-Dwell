using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;

namespace DreamDwell.Services.Customer;

/// <summary>
/// Rok čuvanja IP adrese u kupčevom dnevniku analiza (zadatak B, B6).
///
/// ODLUKA, NE PREVID: `ClientIp` + upisana adresa + vrijeme je osobni podatak
/// po GDPR-u, a kombinacija je jača od svakog dijela zasebno. Rok je
/// <b>12 mjeseci</b> (konfiguracija <c>Customer:AnalyticsRetentionMonths</c>);
/// nakon njega posao briše IP iz starih zapisa. Redak ostaje — analitika bez
/// identifikatora i dalje vrijedi, a evidencija zloupotrebe za živih slučajeva
/// (mjesec dana unatrag) ne trpi.
///
/// Zašto brisanje IP-a, a ne cijelog retka: „gdje i što ljudi upisuju" ne treba
/// identifikator; politika privatnosti time ostaje usklađena s namjerom.
///
/// Posao NE dodaje ništa identifikacijskije (User-Agent, kolačiće, otisak) —
/// za analitiku ne treba, a svako povećava izloženost.
/// </summary>
public class CustomerAnalyticsRetentionJob : BackgroundService
{
    /// <summary>Zadano: 12 mjeseci. &lt;= 0 gasi posao (npr. za lokalni razvoj).</summary>
    public const string RetentionMonthsConfigKey = "Customer:AnalyticsRetentionMonths";
    public const int DefaultRetentionMonths = 12;

    private static readonly TimeSpan SweepInterval = TimeSpan.FromHours(24);

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<CustomerAnalyticsRetentionJob> _logger;
    private readonly int _retentionMonths;

    /// <summary>
    /// Rok koji je posao STVARNO pročitao iz konfiguracije, u mjesecima.
    /// &lt;= 0 znači namjerno isključeno.
    ///
    /// Izloženo zbog testa: bez ovoga se „konfiguracija je pala na zadano" nije
    /// dalo provjeriti drukčije nego preko iznimke koju baci relacijski upit na
    /// InMemory provideru — a test koji ovisi o TIPU tuđe iznimke pada iz
    /// krivih razloga.
    /// </summary>
    public int RetentionMonths => _retentionMonths;

    public CustomerAnalyticsRetentionJob(
        IServiceScopeFactory scopeFactory,
        IConfiguration configuration,
        ILogger<CustomerAnalyticsRetentionJob> logger)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;

        // Nevaljan unos NIJE „isključeno": tiho ugašen rok bio bi povratak na
        // „zapis zauvijek" bez odluke, pa se koristi zadana vrijednost i to se
        // zapiše. Namjerno isključenje (<= 0) se poštuje.
        var raw = configuration[RetentionMonthsConfigKey];
        if (int.TryParse(raw, out var parsed))
        {
            _retentionMonths = parsed;
        }
        else
        {
            _retentionMonths = DefaultRetentionMonths;
            _logger.LogWarning(
                "Customer:AnalyticsRetentionMonths nije razumno postavljen ({Raw}); koristi se zadano {Default} mjeseci",
                raw, DefaultRetentionMonths);
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Prvi prolaz odmah na startu: kontejner koji se digao nakon mjesec
        // dana stoja prvi put ne smije čekati dan za usklađenje.
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await SweepAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                // Rok čuvanja je obveza, ali njegov privremeni kvar ne smije
                // rušiti proces — idući prolaz pokušava ponovno.
                _logger.LogError(ex, "Čišćenje IP adresa iz CustomerAnalysisLog nije uspjelo; pokušava se ponovno za 24 h");
            }

            try
            {
                await Task.Delay(SweepInterval, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    /// <summary>Briše IP iz zapisa starijih od roka. Vraća koliko ih je dirnuto.</summary>
    public async Task<int> SweepAsync(CancellationToken ct)
    {
        // Namjerno isključen rok (konfiguracija <= 0) — provjera postoji da se
        // „isključeno" ne bi tiho pretvorilo u „briši sve" (cutoff u budućnosti).
        if (_retentionMonths <= 0) return 0;

        using var scope = _scopeFactory.CreateScope();
        var context = scope.ServiceProvider.GetRequiredService<DreamDwellContext>();

        var cutoff = DateTime.UtcNow.AddMonths(-_retentionMonths);

        // Anonimizira se samo IP; adresa i ishod ostaju (analitika), a
        // prazni/NULL IP se ne dira — upit ostaje idempotentan.
        var touched = await context.CustomerAnalysisLog
            .Where(l => l.RequestedAt < cutoff && l.ClientIp != null && l.ClientIp != "")
            .ExecuteUpdateAsync(s => s.SetProperty(l => l.ClientIp, (string?)null), ct);

        if (touched > 0)
        {
            _logger.LogInformation(
                "Rok čuvanja: IP izbrisan iz {Count} zapisa starijih od {Months} mjeseci",
                touched, _retentionMonths);
        }
        return touched;
    }
}
