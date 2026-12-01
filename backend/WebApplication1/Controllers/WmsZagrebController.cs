using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using DreamDwell.Auth;
using Microsoft.AspNetCore.Authentication.JwtBearer;

namespace DreamDwell.Controllers;

/// <summary>
/// Proxy za WMS GetFeatureInfo na javni Geoportal Grada Zagreba (strategijska karta buke SKB),
/// radi izbjegavanja CORS problema u pregledniku.
/// </summary>
[ApiController]
[Route("api/[controller]")]
// Strateška karta buke. Brava na klasi vrijedi za SVAKU akciju: `skb-feature-info`
// je prije imao vlastiti [AllowAnonymous], što je značilo da mu RequiresSection/
// RequiresAnalysis propuštaju anonimnog pozivatelja (tokenId == null) — zatvorena
// vrata koja su ostala širom otvorena. Interni alat prolazi Keycloak bearerom
// preko globalnog fetch wrappera, kupac svojim tokenom.
[RequiresSection("noise")]
[RequiresAnalysis]
[Authorize(AuthenticationSchemes = $"{JwtBearerDefaults.AuthenticationScheme},{CustomerAuth.Scheme}")]
public class WmsZagrebController : ControllerBase
{
    private const string SkbOwsBase =
        "https://geoportal.zagreb.hr/Public/StrategijskoPlaniranje_Public/MapServer/WMSServer/SKB_GradZagreb_Public/ows";

    private static readonly Regex SafeLayer = new(
        @"^SKB_R4_[A-Za-z0-9_]+$",
        RegexOptions.CultureInvariant | RegexOptions.Compiled);

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ILogger<WmsZagrebController> _logger;

    public WmsZagrebController(IHttpClientFactory httpClientFactory, ILogger<WmsZagrebController> logger)
    {
        _httpClientFactory = httpClientFactory;
        _logger = logger;
    }

    /// <summary>
    /// WMS 1.3.0 GetFeatureInfo — upit u točki (I,J) unutar danog BBOX-a i rastera WIDTH×HEIGHT (klijent šalje sve).
    /// Nasljeđuje brave s klase (JWT/Customer + sekcija + propusnica) — vidi komentar na kontroleru.
    /// </summary>
    [HttpGet("skb-feature-info")]
    public async Task<IActionResult> GetSkbFeatureInfo(
        [FromQuery] string layer,
        [FromQuery] double west,
        [FromQuery] double south,
        [FromQuery] double east,
        [FromQuery] double north,
        [FromQuery] int width,
        [FromQuery] int height,
        [FromQuery] int i,
        [FromQuery] int j,
        [FromQuery] string style = "strateska_karta_buke_r4",
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(layer) || layer.Length > 120 || !SafeLayer.IsMatch(layer))
            return BadRequest("Neispravan parametar layer.");

        if (width < 1 || width > 4096 || height < 1 || height > 4096)
            return BadRequest("Neispravna dimenzija prikaza (width/height).");

        if (i < 0 || i >= width || j < 0 || j >= height)
            return BadRequest("Neispravne koordinate piksela (i, j).");

        // Grubi okvir Grada Zagreba (WGS84) — client šalje west,south,east,north
        // Rubovi viewa mogu biti južnije od 45.55 (npr. south ≈ 45.539) i sjevernije od 46.05 (npr. north ≈ 46.07).
        if (west < 15.5 || east > 16.35 || south < 45.52 || north > 46.12 || west >= east || south >= north)
            return BadRequest("BBOX izvan dopuštenog područja.");

        var inv = CultureInfo.InvariantCulture;
        // WMS 1.3.0 + CRS=EPSG:4326: OGC koristi redoslijed osi kao u definiciji EPSG:4326
        // (latitude, longitude) → BBOX = minLat,minLon,maxLat,maxLon (= south,west,north,east).
        // ArcGIS MapServer isto očekuje ovaj redoslijed za EPSG:4326 (za CRS:84 bio bi lon,lat).
        var bbox4326 = string.Join(',', south.ToString(inv), west.ToString(inv), north.ToString(inv), east.ToString(inv));
        var q = new Dictionary<string, string>
        {
            ["SERVICE"] = "WMS",
            ["VERSION"] = "1.3.0",
            ["REQUEST"] = "GetFeatureInfo",
            ["LAYERS"] = layer,
            ["QUERY_LAYERS"] = layer,
            ["STYLES"] = string.IsNullOrWhiteSpace(style) ? "" : style,
            ["INFO_FORMAT"] = "application/json",
            ["CRS"] = "EPSG:4326",
            ["BBOX"] = bbox4326,
            ["WIDTH"] = width.ToString(inv),
            ["HEIGHT"] = height.ToString(inv),
            ["I"] = i.ToString(inv),
            ["J"] = j.ToString(inv),
            ["FEATURE_COUNT"] = "10",
        };

        var qs = string.Join('&', q.Select(kv =>
            $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));

        var url = $"{SkbOwsBase}?{qs}";

        try
        {
            var client = _httpClientFactory.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(25);
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.TryAddWithoutValidation("Accept", "application/json, */*");

            using var resp = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            var body = await resp.Content.ReadAsStringAsync(cancellationToken);

            if (!resp.IsSuccessStatusCode)
            {
                _logger.LogWarning("WMS GetFeatureInfo HTTP {Status}: {Snippet}",
                    (int)resp.StatusCode, body.Length > 200 ? body[..200] : body);
                return StatusCode((int)resp.StatusCode, body);
            }

            var ct = resp.Content.Headers.ContentType?.MediaType ?? "application/json";
            return Content(body, ct);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "WMS GetFeatureInfo failed");
            return StatusCode(502, "Greška pri pozivu WMS");
        }
    }
}
