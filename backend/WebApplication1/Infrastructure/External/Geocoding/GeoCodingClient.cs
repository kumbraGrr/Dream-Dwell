using AutoMapper;
using Core.Geo;
using Core.Infrastructure.External.Geocoding;
using Core.Infrastructure.External.Interface;
using Infrastructure.External.Geocoding.Models;
using Microsoft.Extensions.Logging;
using NetTopologySuite.Geometries;
using Newtonsoft.Json;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;

namespace Infrastructure.External.Geocoding;
public class GeoCodingClient : IGeoCodingClient
{
    private static string Enc(string? value) => Uri.EscapeDataString(value ?? string.Empty);

    private readonly HttpClient _httpClient;
    private readonly IMapper _mapper;
    private readonly ILogger<GeoCodingClient> _logger;

    public GeoCodingClient(
        IHttpClientFactory httpClientFactory,
        IMapper mapper,
        ILogger<GeoCodingClient> logger)
    {
        _httpClient = httpClientFactory.CreateClient("GeocodingClient");
        _mapper = mapper;
        _logger = logger;
    }

    public async Task<IEnumerable<ForwardGeocodeResult>?> ForwardGeocode(AddressModel address)
    {
        // Structured search only (no `q`). Nominatim 4+ rejects mixing free-text `q` with structured params.
        // Values must be URL-encoded (spaces, diacritics, &).
        var query =
            $"city={Enc(address.City)}&" +
            $"country={Enc(address.Country)}&" +
            $"street={Enc(address.Street)}&" +
            $"format=json&" +
            $"viewbox=15.8,45.7,16.2,45.9&bounded=1&" +
            $"limit=10&addressdetails=1&extratags=1";

        var response = await _httpClient.GetAsync($"search?{query}");
        if (!response.IsSuccessStatusCode)
        {
            _logger.LogError("Failed to get geocoding response for address: {Query}", query);
            return null;
        }

        var content = await response.Content.ReadAsStringAsync();
        var geoCodingResponse = JsonConvert.DeserializeObject<List<GeoCodingResponse>>(content);

        if (geoCodingResponse != null && geoCodingResponse.Count() != 0)
        {
            return geoCodingResponse.Select(x => new ForwardGeocodeResult(new CoordinateModel(x.Latitude, x.Longitude), x.DisplayName));
        }
        else
        {
            _logger.LogError("Failed to deserialize geocoding response for address: {Query}", query);
            return null;
        }
    }

    public async Task<string> RawForwardGeocode(string query)
    {
        // Free-text search only: Nominatim 4+ returns 400 if `q` is combined with structured city/country.
        var combined = $"{query}, Zagreb, Croatia";
        var rawQuery = $"q={Enc(combined)}&format=json&" +
                      $"viewbox=15.8,45.7,16.2,45.9&bounded=1&" +
                      $"limit=10&addressdetails=1&extratags=1";

        var response = await _httpClient.GetAsync($"search?{rawQuery}");
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync();
            _logger.LogError(
                "Failed to get geocoding response for address: {Query}. Status: {StatusCode}. Body: {Body}",
                query,
                response.StatusCode,
                body.Length > 500 ? body[..500] + "…" : body);
            return "[]"; // Return empty JSON array instead of null
        }

        return await response.Content.ReadAsStringAsync();
    }

    public async Task<string> RawForwardGeocodeBounded(string query, double west, double south, double east, double north)
    {
        // No ", Zagreb, Croatia" suffix, on purpose. That suffix broke two things on
        // the customer page: towns in the surrounding county ("Samobor, Zagreb,
        // Croatia") and re-searching a picked suggestion's full display name
        // ("10, Ilica, ..., Hrvatska, Zagreb, Croatia"), which Nominatim could not
        // resolve. The area is enforced by the viewbox here and by polygons upstream.
        var inv = CultureInfo.InvariantCulture;
        var rawQuery = $"q={Enc(query)}&format=json&" +
                       $"viewbox={west.ToString(inv)},{south.ToString(inv)},{east.ToString(inv)},{north.ToString(inv)}&bounded=1&" +
                       $"limit=10&addressdetails=1";

        var response = await _httpClient.GetAsync($"search?{rawQuery}");
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync();
            _logger.LogError(
                "Bounded geocoding failed for query of length {Length}. Status: {StatusCode}. Body: {Body}",
                query?.Length ?? 0,
                response.StatusCode,
                body.Length > 500 ? body[..500] + "…" : body);
            return "[]";
        }

        return await response.Content.ReadAsStringAsync();
    }

    public async Task<string> RawReverseGeocode(double lat, double lon)
    {
        var rawQuery = $"lat={lat.ToString(CultureInfo.InvariantCulture.NumberFormat)}" +
                       $"&lon={lon.ToString(CultureInfo.InvariantCulture.NumberFormat)}" +
                       $"&format=json&addressdetails=1";

        var response = await _httpClient.GetAsync($"reverse?{rawQuery}");
        if (!response.IsSuccessStatusCode)
        {
            _logger.LogWarning("Raw reverse geocode failed for ({Lat}, {Lon}): {Status}", lat, lon, response.StatusCode);
            return "{}";
        }

        return await response.Content.ReadAsStringAsync();
    }

    public async Task<GeocodingLocationModel?> ReverseGeocode(CoordinateModel coordinate)
    {
        var query = $"lat={coordinate.Lat.ToString(CultureInfo.InvariantCulture.NumberFormat)}" +
                    $"&lon={coordinate.Lon.ToString(CultureInfo.InvariantCulture.NumberFormat)}" +
                    $"&format=json&addressdetails=1";

        var response = await _httpClient.GetAsync($"reverse?{query}");
        if (!response.IsSuccessStatusCode)
        {
            _logger.LogWarning(
                "Reverse geocode failed for coordinate {Query}: {StatusCode}",
                query,
                response.StatusCode);
            return null;
        }

        var result = await response.Content.ReadAsStringAsync();
        if (string.IsNullOrWhiteSpace(result))
        {
            _logger.LogWarning("Reverse geocode returned an empty response for coordinate: {Query}", query);
            return null;
        }

        try
        {
            var parsedResult = JsonConvert.DeserializeObject<GeoCodingResponse>(result);
            if (parsedResult == null)
            {
                _logger.LogWarning("Reverse geocode returned no location for coordinate: {Query}", query);
                return null;
            }

            return _mapper.Map<GeocodingLocationModel>(parsedResult);
        }
        catch (JsonException ex)
        {
            _logger.LogWarning(ex, "Failed to deserialize reverse geocoding response for coordinate: {Query}", query);
            return null;
        }
    }
}
