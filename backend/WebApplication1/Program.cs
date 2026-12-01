using Business.Services.DataServices;
using Business.Services.GenericServices;
using Business.Services.Geom;
using Business.Services.PlannedProjects;
using Core.Infrastructure.External.Interface;
using Core.Infrastructure.Repositories.Generic;
using Core.Services.DataServices;
using Core.Services.LocationScoring;
using Core.Services.TransformService;
using Microsoft.AspNetCore.Authorization;
using DreamDwell.Configuration;
using DreamDwell.HealthChecks;
using DreamDwell.Middleware;
using DreamDwell.ServiceExtensions;
using Infrastructure.Data.Database;
using Infrastructure.Data.Repositories;
using Infrastructure.Services;
using Infrastructure.External.Geocoding;
using Infrastructure.External.Routing;
using Infrastructure.External.Routing.TomTom;
using Infrastructure.External.OpenTripPlanner;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using DreamDwell.Auth;
using DreamDwell.Services.Customer;
using Microsoft.Extensions.Options;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using NetTopologySuite.IO.Converters;
using Npgsql;
using Serilog;
using System.Globalization;
using System.IdentityModel.Tokens.Jwt;
using System.Text.Json.Serialization;
using Core.Services.Services;
using Business.Services;
using DreamDwell.Services;
using DreamDwell.Services.Ai;
using System.Collections.Generic;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

// Configure Serilog
Log.Logger = new LoggerConfiguration()
    .Enrich.FromLogContext()
    .WriteTo.Console(
        outputTemplate: "[{Timestamp:HH:mm:ss} {Level:u3}] {SourceContext}: {Message:lj}{NewLine}{Exception}")
    .WriteTo.File(
        path: "logs/dreamdwell-.log",
        rollingInterval: RollingInterval.Day,
        retainedFileCountLimit: 7,
        outputTemplate: "[{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz} {Level:u3}] {SourceContext}: {Message:lj}{NewLine}{Exception}")
    .WriteTo.Debug()
    .CreateLogger();

var builder = WebApplication.CreateBuilder(args);

// Use Serilog for logging
builder.Host.UseSerilog();

// Culture — set the process-wide default so every new thread / task inherits hr-HR
// parsing/formatting. Assigning `CurrentCulture` directly only affects the startup
// thread, which is unreliable under ASP.NET's async request pipeline.
var hr = new CultureInfo("hr");
CultureInfo.DefaultThreadCurrentCulture = hr;
CultureInfo.DefaultThreadCurrentUICulture = hr;

// HTTP JSON
builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.NumberHandling = JsonNumberHandling.AllowNamedFloatingPointLiterals;
});

// External Http clients
builder.Services.AddHttpClient<IRoutingClient>("RoutingClient", client =>
{
    client.BaseAddress = new Uri(builder.Configuration["Valhalla:BaseUrl"] ?? "http://localhost:8002/");
});

builder.Services.AddHttpClient("TomTomRoutingClient", client =>
{
    client.BaseAddress = new Uri(builder.Configuration["TomTom:BaseUrl"] ?? "https://api.tomtom.com/");
});

// When false (default): rewrite http://nominatim:8080 → http://localhost:8080 so dotnet run / VS on the host works.
// Set Nominatim__UseDockerInternalHost=true only for the API container in Docker Compose (same network as the nominatim service).
// If that flag is true while the API runs on the host, the hostname "nominatim" will not resolve — set the flag to false for local dev.
string ResolveNominatimBaseUrl()
{
    var configured = builder.Configuration["Nominatim:BaseUrl"] ?? "http://localhost:8080/";
    var useDockerInternalHost = builder.Configuration.GetValue("Nominatim:UseDockerInternalHost", false);
    if (useDockerInternalHost)
        return configured;
    if (Uri.TryCreate(configured, UriKind.Absolute, out var u) &&
        string.Equals(u.Host, "nominatim", StringComparison.OrdinalIgnoreCase))
    {
        return "http://localhost:8080/";
    }
    return configured;
}

var nominatimBaseUrl = ResolveNominatimBaseUrl();
// GeoCodingClient may build requests from IConfiguration, not only from the HttpClient BaseAddress — keep config in sync.
builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
{
    ["Nominatim:BaseUrl"] = nominatimBaseUrl
});
Log.Information(
    "Geocoding Nominatim base URL: {Url} (UseDockerInternalHost={UseDocker})",
    nominatimBaseUrl,
    builder.Configuration.GetValue("Nominatim:UseDockerInternalHost", false));

builder.Services.AddHttpClient("GeocodingClient", client =>
{
    client.BaseAddress = new Uri(nominatimBaseUrl);
    // Nominatim (public or self-hosted) expects an identifying User-Agent; missing/invalid UA can yield 4xx.
    client.DefaultRequestHeaders.UserAgent.ParseAdd("DreamDwell/1.0 (+https://app.mapzez.com)");
});

// Controllers and Swagger
builder.Services.Configure<SettlementsSpatialOptions>(builder.Configuration.GetSection(SettlementsSpatialOptions.SectionName));
builder.Services.Configure<AdminOpcineSpatialOptions>(builder.Configuration.GetSection(AdminOpcineSpatialOptions.SectionName));
builder.Services.Configure<ZoneRankingOptions>(builder.Configuration.GetSection(ZoneRankingOptions.SectionName));

builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.Converters.Add(new GeoJsonConverterFactory());
    });

builder.Services.AddHttpClient();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new() { Title = "DreamDwell API", Version = "v1" });
    c.AddSecurityDefinition("Bearer", new()
    {
        Name = "Authorization",
        Type = Microsoft.OpenApi.Models.SecuritySchemeType.ApiKey,
        Scheme = "Bearer",
        BearerFormat = "JWT",
        In = Microsoft.OpenApi.Models.ParameterLocation.Header,
        Description = "JWT Authorization header using the Bearer scheme. Example: \"Authorization: Bearer {token}\""
    });
    c.AddSecurityRequirement(new()
    {
        {
            new()
            {
                Reference = new()
                {
                    Type = Microsoft.OpenApi.Models.ReferenceType.SecurityScheme,
                    Id = "Bearer"
                }
            },
            Array.Empty<string>()
        }
    });
});

// Authentication & Authorization
// ValidAudiences list comes from Keycloak:ValidAudiences (comma-separated or
// JSON array). Falls back to the single Keycloak:Audience for backward compat.
var validAudiences = builder.Configuration
    .GetSection("Keycloak:ValidAudiences")
    .Get<string[]>()
    ?? (builder.Configuration["Keycloak:ValidAudiences"]?
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
    ?? new[] { builder.Configuration["Keycloak:Audience"] ?? "account" };

var keycloakAuthority = builder.Configuration["Keycloak:Authority"]?.Trim();
if (string.IsNullOrEmpty(keycloakAuthority)
    || !Uri.TryCreate(keycloakAuthority, UriKind.Absolute, out var keycloakAuthorityUri)
    || (keycloakAuthorityUri.Scheme != Uri.UriSchemeHttp && keycloakAuthorityUri.Scheme != Uri.UriSchemeHttps))
{
    throw new InvalidOperationException(
        "Keycloak:Authority must be set to the realm discovery URL (absolute http/https), e.g. " +
        "\"https://auth.example.com/realms/dreamdwell\". " +
        "In Docker Compose this is built from KEYCLOAK_HOSTNAME + KEYCLOAK_REALM; if KEYCLOAK_HOSTNAME is empty " +
        "you get \"/realms/...\" and JWT validation fails with IDX10204 (ValidIssuer empty). " +
        $"Current value: \"{keycloakAuthority ?? "(null)"}\".");
}

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.Authority = keycloakAuthority;
        options.Audience = builder.Configuration["Keycloak:Audience"];
        options.RequireHttpsMetadata = builder.Configuration.GetValue<bool>("Keycloak:RequireHttps");
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ClockSkew = TimeSpan.Zero,
            ValidAudiences = validAudiences
        };
    })
    // Kupčeva shema: token iz zaglavlja X-Customer-Token, za javnu stranicu
    // /analiza. Namjerno shema, a ne [AllowAnonymous] + ručna provjera — prvi
    // endpoint na kojem netko zaboravi provjeru bio bi otvoren internetu.
    // FallbackPolicy ispod ostaje netaknut.
    .AddScheme<CustomerTokenOptions, CustomerTokenAuthenticationHandler>(
        CustomerAuth.Scheme, _ => { });

// Deny by default. Without a fallback policy any controller that simply forgot
// [Authorize] is wide open — that was the case for OpenTripPlannerController and
// WmsZagrebController, and MarketPriceController served the entire scraped
// listings table anonymously.
//
// Endpoints that must stay public opt out explicitly with [AllowAnonymous]:
//   • SharedReportController GET /api/report/{id} — the client-facing report link
//   • MapHealthChecks("/health") and ("/ready") — probes bypass authorization
//     because they are mapped outside the controller pipeline.
//
// Adding a new public endpoint is therefore a deliberate act, not an omission.
builder.Services.AddAuthorization(options =>
{
    options.FallbackPolicy = new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build();
});

// Rate limiting — AI insight endpoint (20 requests / hour / authenticated user, IP fallback).
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (context, cancellationToken) =>
    {
        context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        await context.HttpContext.Response.WriteAsJsonAsync(
            new { error = "Previše zahtjeva za AI tumačenje. Limit je 20 zahtjeva po satu." },
            cancellationToken: cancellationToken);
    };
    options.AddPolicy("AiInsight", httpContext =>
    {
        var userId =
            httpContext.User?.FindFirst("sub")?.Value
            ?? httpContext.User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
            ?? httpContext.User?.Identity?.Name
            ?? httpContext.Connection.RemoteIpAddress?.ToString()
            ?? "anonymous";
        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: userId,
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 20,
                Window = TimeSpan.FromHours(1),
                QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                QueueLimit = 0,
                AutoReplenishment = true,
            });
    });

    // Kupčeva analiza. Token se može proslijediti dalje — tko ga ima, ima i
    // pristup — pa uz ukupnu kvotu treba i granica po satu. Bez nje jedan
    // podijeljen link može u minuti potrošiti cijeli paket.
    //
    // Particija je Id tokena, ne IP: kupac iza CGNAT-a ne smije ispaštati zbog
    // susjeda, a napadač iza više IP-eva ne smije zaobići granicu.
    options.AddPolicy(CustomerRateLimit.PolicyName, httpContext =>
    {
        var key =
            httpContext.User?.FindFirst(CustomerAuth.TokenIdClaim)?.Value
            ?? httpContext.Connection.RemoteIpAddress?.ToString()
            ?? "anonymous";

        var perHour = httpContext.RequestServices
            .GetService<IOptions<CustomerAnalysisOptions>>()?.Value.AnalysesPerHour ?? 30;

        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: key,
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = perHour,
                Window = TimeSpan.FromHours(1),
                QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                QueueLimit = 0,
                AutoReplenishment = true,
            });
    });

    // Put do posla — isti ključ, ZASEBAN brojač. Zajednički bi značio da
    // odredišta jedu analize: osam lokacija s po tri odredišta probije granicu
    // od 30 i kupac dobije „previše pretraga" usred posla koji je platio.
    options.AddPolicy(CustomerRateLimit.CommutePolicyName, httpContext =>
    {
        var key =
            httpContext.User?.FindFirst(CustomerAuth.TokenIdClaim)?.Value
            ?? httpContext.Connection.RemoteIpAddress?.ToString()
            ?? "anonymous";

        var perHour = httpContext.RequestServices
            .GetService<IOptions<CustomerAnalysisOptions>>()?.Value.CommutesPerHour ?? 60;

        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: key,
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = perHour,
                Window = TimeSpan.FromHours(1),
                QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                QueueLimit = 0,
                AutoReplenishment = true,
            });
    });

    // Prijedlozi adresa dok kupac tipka. ZASEBAN brojač: dijeliti ga s
    // analizama značilo bi da tipkanje troši ono što je kupac platio, a s
    // odredištima da tražilica jede TomTomov budžet. Ovo štiti treće — da
    // podijeljen link ne postane besplatan geokodirajući servis.
    options.AddPolicy(CustomerRateLimit.SuggestPolicyName, httpContext =>
    {
        var key =
            httpContext.User?.FindFirst(CustomerAuth.TokenIdClaim)?.Value
            ?? httpContext.Connection.RemoteIpAddress?.ToString()
            ?? "anonymous";

        var perHour = httpContext.RequestServices
            .GetService<IOptions<CustomerAnalysisOptions>>()?.Value.SuggestionsPerHour ?? 300;

        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: key,
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = perHour,
                Window = TimeSpan.FromHours(1),
                QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                QueueLimit = 0,
                AutoReplenishment = true,
            });
    });

    // Čitanja spodatcima (cijene i slični agregati). Ti endpointi ne primaju
    // koordinate pa ih propusnica ne može vezati uz plaćenu lokaciju — bez
    // ovoga jedna 15-minutna propusnica preuzima cijelu tablicu. Ključ po
    // tokenu kao i ostali; granica je obujam, ne pravo pristupa.
    options.AddPolicy(CustomerRateLimit.DataReadsPolicyName, httpContext =>
    {
        var key =
            httpContext.User?.FindFirst(CustomerAuth.TokenIdClaim)?.Value
            ?? httpContext.Connection.RemoteIpAddress?.ToString()
            ?? "anonymous";

        var perHour = httpContext.RequestServices
            .GetService<IOptions<CustomerAnalysisOptions>>()?.Value.DataReadsPerHour ?? 240;

        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: key,
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = perHour,
                Window = TimeSpan.FromHours(1),
                QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                QueueLimit = 0,
                AutoReplenishment = true,
            });
    });

    // Vozni redovi (OTP). ZASEBAN brojač od odredišta, i to nije uređivanje
    // ukusa: jedno odredište je 16 upita OTP-u, pa bi zajednički brojač od 60
    // značio da JEDNA analiza s tri odredišta pojede 51 mjesto i sljedeća
    // ostane bez ijednog — kupac dobiva „previše zahtjeva" usred posla koji je
    // platio. Uz to štite različite stvari: odredišta TomTomov račun, ovo naš
    // vlastiti OTP.
    //
    // Ovaj endpoint je i bez ograničenja bio vezan uz plaćenu adresu
    // (`RequiresAnalysis` prikuje `fromLat`/`fromLon`), pa je ovo granica
    // obujma, ne prava pristupa.
    options.AddPolicy(CustomerRateLimit.TripPlanPolicyName, httpContext =>
    {
        var key =
            httpContext.User?.FindFirst(CustomerAuth.TokenIdClaim)?.Value
            ?? httpContext.Connection.RemoteIpAddress?.ToString()
            ?? "anonymous";

        var perHour = httpContext.RequestServices
            .GetService<IOptions<CustomerAnalysisOptions>>()?.Value.TripPlansPerHour ?? 240;

        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: key,
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = perHour,
                Window = TimeSpan.FromHours(1),
                QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                QueueLimit = 0,
                AutoReplenishment = true,
            });
    });
});

var dataSourceBuilder = new NpgsqlDataSourceBuilder(builder.Configuration.GetConnectionString("DreamDwellDatabase"));
dataSourceBuilder.UseNetTopologySuite();

// Required for the jsonb columns that map to CLR types other than string /
// JsonDocument — PlannedProjectSource.FieldMapping / CategoryMapping /
// StatusMapping are Dictionary<string,string?>.
//
// Npgsql 8 removed reflection-based JSON mapping from the default resolvers.
// Without this line reading such a column throws deep inside
// UnsupportedTypeInfoResolver ("Reading is not supported for type ..."), which
// surfaces as a bare 500 on GET /api/PlannedProject/sources and reads like a
// database problem rather than a serializer configuration one.
//
// Enabling it only ADDS resolvers for types that previously threw; columns
// already mapped as text or JsonDocument are unaffected. The trimming/NativeAOT
// caveat in the Npgsql docs does not apply — this runs as a normal container.
dataSourceBuilder.EnableDynamicJson();

var dataSource = dataSourceBuilder.Build();

builder.Services.AddDbContext<DreamDwellContext>(options =>
    options.UseNpgsql(dataSource, o => o.UseNetTopologySuite()));

builder.Services.AddAutoMapper(typeof(DreamDwell.Mapper.AutoMapper));

// Application services
builder.Services.AddDataServices();
// Brava na sekcijama za kupčevu stranicu + keš koji je nosi.
builder.Services.AddMemoryCache();
builder.Services.AddScoped<ICustomerSectionGate, CustomerSectionGate>();
// Brava na retcima POI kategorija (Config/Score odgovori) — koristi isti gate.
builder.Services.AddScoped<ICustomerCategoryFilter, CustomerCategoryFilter>();
// Rok čuvanja IP-a u dnevniku analiza (zadatak B, B6): 12 mjeseci, konfigurabilno
// preko Customer:AnalyticsRetentionMonths. Odluka o GDPR-u, ne tehnička
// pogodnost — v. komentar na CustomerAnalysisLogEntry.
builder.Services.AddHostedService<CustomerAnalyticsRetentionJob>();
// Jezgra calculate-science računa — jedan model za interni alat i kupca
// (paritet ocjene, PLAN-analiza-v2 BLOK 2).
builder.Services.AddScoped<IScienceScoreCalculator, ScienceScoreCalculator>();
// Kupčev ulaz u ocjenjivanje iz baze (nefiltrirano), za CustomerScoreController.
builder.Services.AddScoped<ICustomerScoreService, CustomerScoreService>();
// Tlocrt zgrade na koordinati — dijele ga Buildings/at-location i sastavljač
// ulaza u ocjenu. Bez zajedničkog upita ekran bez odabrane zgrade računa
// sadržavanje zone po točki, a karta po preklapanju ≥ 50 % — dvije ocjene za
// istu adresu (NALAZ-cetiri-ocjene.md).
builder.Services.AddScoped<IBuildingFootprintResolver, BuildingFootprintResolver>();
// Područje koje kupčeva stranica pokriva — poligoni iz "Admin_areas", ključevi u
// konfiguraciji (Customer:ServiceArea). Singleton: drži samo konfiguraciju i keš.
builder.Services.Configure<ServiceAreaOptions>(
    builder.Configuration.GetSection(ServiceAreaOptions.SectionName));
builder.Services.AddSingleton<IServiceArea, ServiceArea>();
// JEDINI put tekst → točka za kupčevu stranicu: prijedlozi, analiza, odredište.
// Dok ih je bilo tri, prijedlog je znao dati adresu koju analiza ne nađe.
builder.Services.AddScoped<ICustomerAddressResolver, CustomerAddressResolver>();
// Reverzibilni šifrat URL-a pristupnih linkova (BLOK 1) — singleton jer su
// ključ i keyId smrznuti konfiguracijom prije prvog korištenja.
builder.Services.AddSingleton<ICustomerTokenCipher, CustomerTokenCipher>();
// Granice kupčeve analize (kvota, rok propusnice, radijus) — konfiguracija.
builder.Services.Configure<CustomerAnalysisOptions>(
    builder.Configuration.GetSection(CustomerAnalysisOptions.SectionName));

builder.Services.AddTransient<IRoutingClient, RoutingClient>();
builder.Services.AddTransient<ITomTomRoutingClient, TomTomRoutingClient>();
builder.Services.AddTransient<IIsochroneService, IsochroneService>();
builder.Services.AddTransient<IGeoCodingClient, GeoCodingClient>();
builder.Services.AddTransient<IStreetsService, StreetsService>();
builder.Services.AddTransient<ILocationScoringService, LocationScoringService>();
builder.Services.AddGenericPointServices();
builder.Services.AddGenericPolylineServices();

// Repositories
builder.Services.AddGenericPointRepositories();
builder.Services.AddGenericPolylineRepositories();
builder.Services.AddGenericPolygonDataRepositories();
builder.Services.AddTransient<IConfigurationRepository, ConfigurationRepository>();
builder.Services.AddTransient<IConfigurationService, ConfigurationService>();
builder.Services.AddTransient<IGenericPointWithConfigRepository, GenericPointWithConfigRepository>();

builder.Services.AddScoped<IH3ScoreService, H3ScoreService>();
builder.Services.AddSingleton<BuildingSunExposureReader>();

// AI insight ("Zatraži AI tumačenje" CTA). Provider is pluggable via DI —
// swap OpenAiInsightProvider for an Anthropic/Azure/Ollama implementation
// without touching the controller, service or cache.
builder.Services.Configure<AiOptions>(builder.Configuration.GetSection(AiOptions.SectionName));
builder.Services.AddHttpClient<IAiInsightProvider, OpenAiInsightProvider>();
builder.Services.AddSingleton<IAiInsightCache, AiInsightCache>();
builder.Services.AddTransient<IAiInsightService, AiInsightService>();

// GraphQL - OpenTripPlanner v2 proxy
builder.Services.AddHttpClient("Otp2Client", client =>
{
    client.BaseAddress = new Uri(builder.Configuration["OpenTripPlanner:BaseUrl"] ?? "http://localhost:8532/otp/");
});
builder.Services.AddTransient<IOtp2Client, Otp2Client>();

// Planned-project importer (Manager "Izvori projekata"). It uses the unnamed
// HttpClient factory registered earlier; one client per run, no shared state.
builder.Services.AddTransient<IPlannedProjectImportService, PlannedProjectImportService>();
// Report block „Planirani gradski zahvati u blizini" (phase D, information only).
builder.Services.AddScoped<DreamDwell.Services.PlannedProjects.IPlannedProjectNearbyService,
    DreamDwell.Services.PlannedProjects.PlannedProjectNearbyService>();

builder.Services
    .AddGraphQLServer()
    .AddQueryType<Infrastructure.External.OpenTripPlanner.Otp2GraphQlQuery>();

// CORS — origins are driven by Cors:AllowedOrigins (comma-separated) from
// appsettings / env (`Cors__AllowedOrigins`). Falls back to a safe localhost
// set so local `dotnet run` without env still works.
var corsOrigins = (builder.Configuration["Cors:AllowedOrigins"]
    ?? "http://localhost:3000,https://localhost:3000,http://localhost:3001,https://localhost:3001")
    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowAllOrigins",
        policy =>
        {
            policy.WithOrigins(corsOrigins)
                  .AllowAnyMethod()
                  .AllowAnyHeader()
                  .AllowCredentials();
        });
});

// Health checks (DB + Keycloak). `/health` is a cheap liveness probe that only
// verifies the process is up; `/ready` runs the dependency checks tagged "ready".
builder.Services.AddHealthChecks()
    .AddCheck<DatabaseHealthCheck>("database", tags: new[] { "ready" })
    .AddCheck<KeycloakHealthCheck>("keycloak", tags: new[] { "ready" });

var app = builder.Build();

/* Stanje šifre pristupnih linkova — ISPIŠI GA NA POKRETANJU.

   Bez ključa se linkovi i dalje izdaju i rade; jedino se URL poslije ne može
   ponovno prikazati. To je namjerno (kriva konfiguracija ne smije rušiti
   prodaju), ali je i tiho: jedini trag bila je poruka u sučelju koja je
   pogađala uzrok i tvrdila da je link „star" — i za link izdan minutu prije.
   Jedan redak u logu na pokretanju štedi pola dana traženja. */
using (var cipherScope = app.Services.CreateScope())
{
    var tokenCipher = cipherScope.ServiceProvider.GetRequiredService<ICustomerTokenCipher>();
    if (tokenCipher.IsConfigured)
    {
        Log.Information("Šifra pristupnih linkova je uključena (keyId={KeyId}).", tokenCipher.KeyId);
    }
    else
    {
        Log.Warning(
            "Šifra pristupnih linkova NIJE uključena — URL se neće moći ponovno prikazati ni za nove linkove. {Reason}",
            tokenCipher.NotConfiguredReason);
    }
}

// Swagger
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

// Global exception handler — must be the OUTERMOST middleware so it can catch
// anything thrown downstream (auth, controllers, EF). Emits ProblemDetails
// with a trace id; keeps stack traces in logs only (redacted in Production).
app.UseMiddleware<GlobalExceptionMiddleware>();

// CORS
app.UseCors("AllowAllOrigins");

// Development-only auth debug. Full JWTs MUST NOT land in log files — anyone
// with log access could replay them until they expire. We emit only the
// claims needed to diagnose token-routing issues, plus a short fingerprint.
if (app.Environment.IsDevelopment())
{
    app.Use(async (context, next) =>
    {
        var authHeader = context.Request.Headers["Authorization"].FirstOrDefault();
        if (authHeader != null && authHeader.StartsWith("Bearer ", StringComparison.Ordinal))
        {
            var token = authHeader.Substring(7);
            // First 8 + last 4 chars is enough to correlate with the client's
            // view of the token, but useless for impersonation.
            var fingerprint = token.Length > 12
                ? $"{token[..8]}…{token[^4..]}"
                : "(short-token)";

            try
            {
                var jsonToken = new JwtSecurityTokenHandler().ReadJwtToken(token);
                Log.Debug(
                    "Auth debug [{Fingerprint}] iss={Issuer} aud=[{Audience}] sub={Subject} exp={Expiry:o}",
                    fingerprint,
                    jsonToken.Issuer,
                    string.Join(",", jsonToken.Audiences),
                    jsonToken.Subject,
                    jsonToken.ValidTo);
            }
            catch (Exception ex)
            {
                Log.Debug(ex, "Auth debug [{Fingerprint}] token parse failed: {Message}",
                    fingerprint, ex.Message);
            }
        }
        await next();
    });
}

app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

// Controllers
app.MapControllers();

// Liveness — cheap; returns Healthy if the process is up. Used by k8s/nginx
// to decide whether to restart the container. Must NOT hit dependencies.
// AllowAnonymous is required now that a FallbackPolicy exists: health endpoints
// are mapped outside the controller pipeline and carry no authorization
// metadata, so the fallback would otherwise apply and the container probes
// would start failing with 401.
app.MapHealthChecks("/health", new Microsoft.AspNetCore.Diagnostics.HealthChecks.HealthCheckOptions
{
    Predicate = _ => false,
    ResponseWriter = HealthCheckResponseWriter.Write,
}).AllowAnonymous();

// Readiness — validates DB + Keycloak. Used by load balancer / compose
// `depends_on: service_healthy` to decide whether to route traffic.
app.MapHealthChecks("/ready", new Microsoft.AspNetCore.Diagnostics.HealthChecks.HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready"),
    ResponseWriter = HealthCheckResponseWriter.Write,
}).AllowAnonymous();

// GraphQL
app.MapGraphQL();

app.Run();

// ---------------------------------------------------------------------------
// Small helper so /health and /ready return structured JSON instead of the
// default plain-text "Healthy" — easier for the log-viewer / dashboard tool.
// ---------------------------------------------------------------------------
internal static class HealthCheckResponseWriter
{
    public static Task Write(HttpContext context, Microsoft.Extensions.Diagnostics.HealthChecks.HealthReport report)
    {
        context.Response.ContentType = "application/json";
        var payload = new
        {
            status = report.Status.ToString(),
            totalDurationMs = report.TotalDuration.TotalMilliseconds,
            checks = report.Entries.Select(e => new
            {
                name = e.Key,
                status = e.Value.Status.ToString(),
                durationMs = e.Value.Duration.TotalMilliseconds,
                description = e.Value.Description,
                error = e.Value.Exception?.Message,
            }),
        };
        return context.Response.WriteAsync(
            System.Text.Json.JsonSerializer.Serialize(payload, new System.Text.Json.JsonSerializerOptions
            {
                PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase,
            }));
    }
}
