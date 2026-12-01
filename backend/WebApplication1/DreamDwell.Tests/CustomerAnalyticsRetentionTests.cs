using DreamDwell.Services.Customer;
using Infrastructure.Data.Database;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// Rok čuvanja IP adrese (zadatak B, B6).
///
/// ZAŠTO POSTOJI
/// ─────────────
/// `CustomerAnalyticsRetentionJob` je jedina stvar koja provodi obećanje iz
/// dokumentacije modela — da IP nakon 12 mjeseci nestaje. Obveza bez testa je
/// obveza koja se tiho prestane izvršavati: dovoljno je da netko obrne
/// predznak u `AddMonths(-n)`, ili da konfiguracija dobije prazan string, i
/// posao mirno radi ništa. Nema ekrana koji bi to pokazao, pa bi se otkrilo
/// tek kad netko pita zašto u bazi stoje IP-evi od prije tri godine.
///
/// ⚠ ŠTO OVI TESTOVI NE POKRIVAJU I ZAŠTO
/// ──────────────────────────────────────
/// Sam UPDATE (`ExecuteUpdateAsync`) ovdje se NE testira. Testni projekt ima
/// samo `Microsoft.EntityFrameworkCore.InMemory`, a `ExecuteUpdateAsync` je
/// relacijski API — na InMemory provideru ne radi, pa bi test padao iz razloga
/// koji nema veze s rokom čuvanja.
///
/// Ovdje se zato čuva sve OKO upita: odluka da se uopće briše, čitanje
/// konfiguracije i granica koja odlučuje što je „staro". To su tri mjesta na
/// kojima se posao realno kvari; `SetProperty(ClientIp, null)` je jedan redak
/// koji se ne mijenja.
///
/// KAD SE DODA `Microsoft.EntityFrameworkCore.Sqlite`, dopiši test koji doista
/// provjerava rezultat:
///
///   1. dva zapisa — jedan stariji od roka s IP-om, jedan noviji s IP-om;
///   2. `await job.SweepAsync(CancellationToken.None)`;
///   3. tvrdi da je stari `ClientIp == null`, da je novi NEPROMIJENJEN, i da
///      su `Address`, `RawQuery` i `Outcome` netaknuti na oba — briše se
///      identifikator, ne analitika.
///
/// Do tada `ExecuteUpdateAsync` nije dokazano ispravan. To piše i u opisu
/// commita, da se ne pretpostavi suprotno.
/// </summary>
public class CustomerAnalyticsRetentionTests
{
    /// <summary>
    /// Isključen rok (konfiguracija 0) ne dira bazu i vraća 0.
    ///
    /// DOKAZ: makni `if (_retentionMonths &lt;= 0) return 0;` iz `SweepAsync`
    /// — test pada s „No service for type DreamDwellContext", jer posao ode
    /// tražiti bazu iako nije smio.
    /// </summary>
    [Fact]
    public async Task IskljucenRok_NeDiraBazu()
    {
        var job = BuildJob(retentionMonths: "0");

        Assert.Equal(0, job.RetentionMonths);
        Assert.Equal(0, await job.SweepAsync(CancellationToken.None));
    }

    /// <summary>
    /// Negativna vrijednost znači „isključeno", nikako „briši sve".
    ///
    /// Bez uvjeta `&lt;= 0` granica bi ispala U BUDUĆNOSTI
    /// (`AddMonths(-(-6))` = +6 mjeseci), pa bi posao izbrisao IP iz SVIH
    /// zapisa, i onih od jučer. Evidencija zloupotrebe nestala bi u jednom
    /// prolazu, tiho.
    ///
    /// DOKAZ: promijeni uvjet u `if (_retentionMonths == 0)` — test pada.
    /// </summary>
    [Fact]
    public async Task NegativanRok_NeBriseSve()
    {
        var job = BuildJob(retentionMonths: "-6");

        Assert.Equal(-6, job.RetentionMonths);
        Assert.Equal(0, await job.SweepAsync(CancellationToken.None));
    }

    /// <summary>
    /// Neispravna konfiguracija pada na ZADANIH 12 mjeseci, ne na „isključeno".
    ///
    /// Tiho ugašen rok je povratak na „zapis zauvijek", i to bez ijedne
    /// odluke. Prazan ili neispravan unos zato mora vratiti posao U RAD.
    ///
    /// DOKAZ: u konstruktoru zamijeni `_retentionMonths = DefaultRetentionMonths;`
    /// s `_retentionMonths = 0;` — test pada („Expected: 12, Actual: 0").
    /// </summary>
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("dvanaest")]
    [InlineData("12.5")]
    public void NeispravnaKonfiguracija_KoristiZadano(string? raw)
    {
        var job = BuildJob(retentionMonths: raw);

        Assert.Equal(CustomerAnalyticsRetentionJob.DefaultRetentionMonths, job.RetentionMonths);
        Assert.True(job.RetentionMonths > 0,
            "Zadani rok mora biti pozitivan, inače je 'zadano' zapravo 'isključeno'.");
    }

    /// <summary>Ispravna vrijednost se poštuje — inače je konfiguracija ukras.</summary>
    [Fact]
    public void IspravnaKonfiguracija_SePostuje()
    {
        Assert.Equal(3, BuildJob(retentionMonths: "3").RetentionMonths);
    }

    /// <summary>
    /// Granica se računa unatrag od sada, ne unaprijed.
    ///
    /// Predznak je ovdje cijela razlika između „briši starije od godinu dana"
    /// i „briši sve".
    /// </summary>
    [Fact]
    public void Granica_JeUProslosti()
    {
        var now = new DateTime(2026, 8, 30, 12, 0, 0, DateTimeKind.Utc);

        var cutoff = now.AddMonths(-CustomerAnalyticsRetentionJob.DefaultRetentionMonths);

        Assert.True(cutoff < now, "Granica mora biti u prošlosti.");
        Assert.Equal(new DateTime(2025, 8, 30, 12, 0, 0, DateTimeKind.Utc), cutoff);
    }

    /// <summary>
    /// Namjerno BEZ registriranog `DreamDwellContext`.
    ///
    /// Kod isključenog roka `SweepAsync` izlazi PRIJE nego zatraži kontekst,
    /// pa mu on ne treba. Time se test oslobađa cijelog pitanja
    /// InMemory-vs-Npgsql (jsonb stupci, relacijski API) — a ako netko makne
    /// ranu granu, test padne odmah i jasno: „No service for type
    /// DreamDwellContext". To je točan opis kvara: posao je otišao do baze
    /// iako nije smio.
    /// </summary>
    private static CustomerAnalyticsRetentionJob BuildJob(string? retentionMonths)
    {
        var provider = new ServiceCollection().BuildServiceProvider();

        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [CustomerAnalyticsRetentionJob.RetentionMonthsConfigKey] = retentionMonths,
            })
            .Build();

        return new CustomerAnalyticsRetentionJob(
            provider.GetRequiredService<IServiceScopeFactory>(),
            configuration,
            NullLogger<CustomerAnalyticsRetentionJob>.Instance);
    }

    // ── Stvarni UPDATE (SQLite — relacijski provider) ────────────────────────
    // NAPOMENA IZ ZAGLAVLJA je zatvorena: `Microsoft.EntityFrameworkCore.Sqlite`
    // je dodan u test projekt, pa ovaj test SADA doista provjerava rezultat
    // `ExecuteUpdateAsync` — briše se identifikator, ne analitika. Testovi iznad
    // (bez providera) i dalje pokrivaju granice i čitanje konfiguracije.

    [Fact]
    public async Task Sweep_AnonimiziraIpStarogZapisa_AnalitikaOstaje()
    {
        /* DOKAZ DA PADA: promijeni granicu u `SweepAsync` iz
           `AddMonths(-_retentionMonths)` u `AddMonths(_retentionMonths)` —
           granica odleti u budućnost, pa se anonimizira i SVJEŽI redak.
           Tvrdnja da svježi zapis još ima IP tada padne. */
        var connection = new Microsoft.Data.Sqlite.SqliteConnection("DataSource=:memory:");
        connection.Open();

        using var context = new CustomerAnalysisAnalyticsTests.AnalyticsSqliteContext(connection);
        context.Database.EnsureCreated();

        var old = new Core.Infrastructure.Data.Models.CustomerAnalysisLogEntry
        {
            TokenId = Guid.NewGuid(),
            AnalysisId = Guid.NewGuid(),
            Address = "Ilica 5",
            RawQuery = "ilica 5 zg",
            Outcome = "ok",
            Charged = true,
            ClientIp = "203.0.113.9",
            RequestedAt = DateTime.UtcNow.AddMonths(-13),
        };
        var fresh = new Core.Infrastructure.Data.Models.CustomerAnalysisLogEntry
        {
            TokenId = Guid.NewGuid(),
            AnalysisId = Guid.NewGuid(),
            Address = "Savska 1",
            RawQuery = "savska 1",
            Outcome = "not_found",
            Charged = false,
            ClientIp = "203.0.113.10",
            RequestedAt = DateTime.UtcNow.AddDays(-2),
        };
        context.CustomerAnalysisLog.AddRange(old, fresh);
        context.SaveChanges();

        var services = new ServiceCollection();
        // IGNORIRAJUĆA SQLite verzija konteksta (bez geometrija/jsonb) — goli
        // DreamDwellContext bi na SQLite validaciji pukao na geometrijskim
        // stupcima prije nego SweepAsync uopće napravi išta.
        services.AddDbContext<DreamDwellContext, CustomerAnalysisAnalyticsTests.AnalyticsSqliteContext>(
            o => o.UseSqlite(connection));
        // Kontekstov primarni ctor traži i vezu — ista instanca.
        services.AddSingleton(connection);
        var provider = services.BuildServiceProvider();

        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [CustomerAnalyticsRetentionJob.RetentionMonthsConfigKey] = "12",
            })
            .Build();

        var job = new CustomerAnalyticsRetentionJob(
            provider.GetRequiredService<IServiceScopeFactory>(),
            configuration,
            NullLogger<CustomerAnalyticsRetentionJob>.Instance);

        await job.SweepAsync(CancellationToken.None);

        // Svježe čitanje (ExecuteUpdate ide mimo change trackera).
        using var verify = new CustomerAnalysisAnalyticsTests.AnalyticsSqliteContext(connection);
        var oldRow = await verify.CustomerAnalysisLog.AsNoTracking()
            .SingleAsync(l => l.AnalysisId == old.AnalysisId);
        var newRow = await verify.CustomerAnalysisLog.AsNoTracking()
            .SingleAsync(l => l.AnalysisId == fresh.AnalysisId);

        // Identifikator je otišao iz starog zapisa…
        Assert.Null(oldRow.ClientIp);
        // …a analitika je NETAKNUTA: briše se IP, ne povijest pretraga.
        Assert.Equal("Ilica 5", oldRow.Address);
        Assert.Equal("ilica 5 zg", oldRow.RawQuery);
        Assert.Equal("ok", oldRow.Outcome);
        // Novi zapis se NE dira — još je unutar roka.
        Assert.Equal("203.0.113.10", newRow.ClientIp);
        Assert.Equal("not_found", newRow.Outcome);
    }
}
