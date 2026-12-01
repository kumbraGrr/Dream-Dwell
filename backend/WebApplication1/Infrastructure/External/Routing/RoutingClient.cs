using Core.Geo;
using Core.Infrastructure.External.Interface;
using Core.Infrastructure.External.Routing.Valhalla.Isochrone;
using Core.Infrastructure.External.Routing.Valhalla.Matrix;
using Core.Infrastructure.External.Routing.Valhalla.Route;
using Microsoft.Extensions.Logging;
using Newtonsoft.Json;
using System.Net.Http.Json;

namespace Infrastructure.External.Routing;
public class RoutingClient : IRoutingClient
{
    private readonly ILogger<RoutingClient> _logger;
    private readonly HttpClient _client;

    public RoutingClient(
        ILogger<RoutingClient> logger,
        IHttpClientFactory httpClientFactory)
    {
        _logger = logger;
        _client = httpClientFactory.CreateClient("RoutingClient");
    }

    public async Task<MatrixResponse> MatrixAsync(List<CoordinateModel> locations, List<CoordinateModel> tragets, string costing)
    {
        var payload = new MatrixRequest(locations, tragets, costing);

        var response = await _client.PostAsJsonAsync("sources_to_targets", payload);
        response.EnsureSuccessStatusCode();
        var content = await response.Content.ReadAsStringAsync();
        return JsonConvert.DeserializeObject<MatrixResponse>(content)!;
    }

    public async Task<RouteResponse> RouteAsync(List<CoordinateModel> locations, string costing)
    {
        var payload = new RouteRequest(locations, costing);

        var response = await _client.PostAsJsonAsync("route", payload);
        response.EnsureSuccessStatusCode();
        var content = await response.Content.ReadAsStringAsync();
        return JsonConvert.DeserializeObject<RouteResponse>(content)!;
    }

    public async Task<IsochroneResponse> IsochroneAsync(CoordinateModel location, string costing, List<double> times)
    {
        var payload = new IsochroneRequest(location, costing, times);

        Console.WriteLine($"Routing request - Location: {location.Lat}, {location.Lon}, Costing: {costing}, Times: {string.Join(",", times)}");

        var response = await _client.PostAsJsonAsync("isochrone", payload);

        if (!response.IsSuccessStatusCode)
        {
            var errorContent = await response.Content.ReadAsStringAsync();
            Console.WriteLine($"Routing service error: {response.StatusCode} - {errorContent}");
            throw new HttpRequestException($"Routing service returned {response.StatusCode}: {errorContent}");
        }

        var content = await response.Content.ReadAsStringAsync();
        return JsonConvert.DeserializeObject<IsochroneResponse>(content)!;
    }
}
