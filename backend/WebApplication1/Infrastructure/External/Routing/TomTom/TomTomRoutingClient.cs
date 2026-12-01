using System.Globalization;
using System.Text.Json;
using Core.Geo;
using Core.Infrastructure.External.Interface;
using Core.Infrastructure.External.Routing.TomTom;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Infrastructure.External.Routing.TomTom;

public class TomTomRoutingClient : ITomTomRoutingClient
{
    private readonly HttpClient _client;
    private readonly ILogger<TomTomRoutingClient> _logger;
    private readonly string _apiKey;

    public TomTomRoutingClient(
        IHttpClientFactory httpClientFactory,
        IConfiguration configuration,
        ILogger<TomTomRoutingClient> logger)
    {
        _client = httpClientFactory.CreateClient("TomTomRoutingClient");
        _logger = logger;
        _apiKey = configuration["TomTom:ApiKey"] ?? string.Empty;
    }

    public async Task<TomTomCarRouteResponse> CalculateCarRouteAsync(
        List<CoordinateModel> locations,
        DepartureTime? departAt = null,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(_apiKey))
        {
            throw new InvalidOperationException("TomTom API key is missing. Configure TomTom:ApiKey in appsettings.");
        }

        if (locations == null || locations.Count < 2)
        {
            throw new ArgumentException("At least two locations are required.", nameof(locations));
        }

        var from = locations[0];
        var to = locations[^1];

        var fromPair = $"{from.Lat.ToString(CultureInfo.InvariantCulture)},{from.Lon.ToString(CultureInfo.InvariantCulture)}";
        var toPair = $"{to.Lat.ToString(CultureInfo.InvariantCulture)},{to.Lon.ToString(CultureInfo.InvariantCulture)}";
        // Zidni sat ide TomTomu NETAKNUT (bez zone = zona ishodišta); ovdje je
        // stajala pretvorba u UTC po zoni SERVERA, koja je u UTC kontejneru
        // pomaknula sve prognoze za dva sata. V. `DepartureTime`.
        var departAtValue = departAt?.Value ?? "now";

        var path = $"routing/1/calculateRoute/{fromPair}:{toPair}/json";
        var query = $"?key={Uri.EscapeDataString(_apiKey)}&traffic=true&travelMode=car&routeType=fastest&departAt={Uri.EscapeDataString(departAtValue)}";

        using var response = await _client.GetAsync($"{path}{query}", cancellationToken);
        var payload = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            _logger.LogError("TomTom routing failed ({StatusCode}): {Payload}", response.StatusCode, payload);
            throw new HttpRequestException($"TomTom routing failed with status {(int)response.StatusCode}.");
        }

        using var document = JsonDocument.Parse(payload);
        var root = document.RootElement;

        if (!root.TryGetProperty("routes", out var routesElement) || routesElement.GetArrayLength() == 0)
        {
            throw new HttpRequestException("TomTom response contains no routes.");
        }

        var route = routesElement[0];
        var summary = route.GetProperty("summary");

        var result = new TomTomCarRouteResponse
        {
            DistanceKm = summary.TryGetProperty("lengthInMeters", out var distanceMeters)
                ? distanceMeters.GetDouble() / 1000.0
                : null,
            TravelTimeMin = summary.TryGetProperty("travelTimeInSeconds", out var travelSeconds)
                ? travelSeconds.GetDouble() / 60.0
                : null,
            TrafficDelayMin = summary.TryGetProperty("trafficDelayInSeconds", out var delaySeconds)
                ? delaySeconds.GetDouble() / 60.0
                : null,
            Coordinates = []
        };

        if (route.TryGetProperty("legs", out var legsElement))
        {
            foreach (var leg in legsElement.EnumerateArray())
            {
                if (!leg.TryGetProperty("points", out var pointsElement))
                {
                    continue;
                }

                foreach (var point in pointsElement.EnumerateArray())
                {
                    if (!point.TryGetProperty("latitude", out var latElement) ||
                        !point.TryGetProperty("longitude", out var lonElement))
                    {
                        continue;
                    }

                    result.Coordinates.Add(new CoordinateModel
                    {
                        Lat = latElement.GetDouble(),
                        Lon = lonElement.GetDouble()
                    });
                }
            }
        }

        return result;
    }

}
