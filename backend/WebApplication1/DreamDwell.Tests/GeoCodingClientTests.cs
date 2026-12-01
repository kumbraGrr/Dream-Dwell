using AutoMapper;
using Core.Geo;
using Core.Infrastructure.External.Geocoding;
using Infrastructure.External.Geocoding;
using Infrastructure.External.Geocoding.Models;
using Microsoft.Extensions.Logging.Abstractions;
using System.Net;
using Xunit;

namespace DreamDwell.Tests;

public class GeoCodingClientTests
{
    [Fact]
    public async Task ReverseGeocode_MapsSingleNominatimObject()
    {
        Uri? requestedUri = null;
        var client = CreateClient(
            """
            {
              "lat": "45.8123",
              "lon": "15.9789",
              "display_name": "Trg bana Jelačića, Zagreb",
              "address": {
                "road": "Trg bana Jelačića",
                "house_number": "1",
                "city": "Zagreb",
                "postcode": "10000",
                "country": "Hrvatska"
              }
            }
            """,
            uri => requestedUri = uri);

        var result = await client.ReverseGeocode(new CoordinateModel(45.8123, 15.9789));

        Assert.NotNull(result);
        Assert.Equal(45.8123, result.Coordinates.Lat, 4);
        Assert.Equal(15.9789, result.Coordinates.Lon, 4);
        Assert.Equal("Trg bana Jelačića", result.Address.StreetName);
        Assert.Contains("addressdetails=1", requestedUri?.Query);
    }

    [Fact]
    public async Task ReverseGeocode_ReturnsNullForMalformedJson()
    {
        var client = CreateClient("{not-json}");

        var result = await client.ReverseGeocode(new CoordinateModel(45.8123, 15.9789));

        Assert.Null(result);
    }

    [Fact]
    public async Task ReverseGeocode_ReturnsNullForEmptyResponse()
    {
        var client = CreateClient(string.Empty);

        var result = await client.ReverseGeocode(new CoordinateModel(45.8123, 15.9789));

        Assert.Null(result);
    }

    [Fact]
    public async Task RawForwardGeocodeBounded_TraziUZadanomPravokutnikuBezDopisanogGrada()
    {
        Uri? requestedUri = null;
        var client = CreateClient("[]", uri => requestedUri = uri);

        await client.RawForwardGeocodeBounded("Perkovčeva 5, Samobor", 15.3, 45.5, 16.7, 46.2);

        var query = Uri.UnescapeDataString(requestedUri!.Query);
        Assert.Contains("viewbox=15.3,45.5,16.7,46.2", query);
        Assert.Contains("bounded=1", query);
        Assert.Contains("q=Perkovčeva 5, Samobor&", query);
        /* DOKAZ: dopiši „, Zagreb, Croatia" kao u RawForwardGeocode — upravo to
           je rušilo mjesta u županiji i ponovnu pretragu ispisa prijedloga. */
        Assert.DoesNotContain("Zagreb", query);
    }

    private static GeoCodingClient CreateClient(string responseBody, Action<Uri>? onRequest = null)
    {
        var handler = new StubHttpMessageHandler(request =>
        {
            onRequest?.Invoke(request.RequestUri!);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(responseBody)
            };
        });
        var httpClient = new HttpClient(handler)
        {
            BaseAddress = new Uri("https://nominatim.test/")
        };

        var mapperConfig = new MapperConfiguration(cfg =>
        {
            cfg.CreateMap<GeoCodingResponse, GeocodingLocationModel>()
                .ForPath(dest => dest.Address.HouseNumber, opt => opt.MapFrom(src => src.Address.HouseNumber))
                .ForPath(dest => dest.Address.StreetName, opt => opt.MapFrom(src => src.Address.Road))
                .ForPath(dest => dest.Address.PostalCode, opt => opt.MapFrom(src => src.Address.Postcode))
                .ForPath(dest => dest.Address.City, opt => opt.MapFrom(src => src.Address.City))
                .ForPath(dest => dest.Address.Country, opt => opt.MapFrom(src => src.Address.Country))
                .ForPath(dest => dest.Coordinates.Lat, opt => opt.MapFrom(src => src.Latitude))
                .ForPath(dest => dest.Coordinates.Lon, opt => opt.MapFrom(src => src.Longitude));
        });

        return new GeoCodingClient(
            new StubHttpClientFactory(httpClient),
            mapperConfig.CreateMapper(),
            NullLogger<GeoCodingClient>.Instance);
    }

    private sealed class StubHttpClientFactory(HttpClient client) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => client;
    }

    private sealed class StubHttpMessageHandler(
        Func<HttpRequestMessage, HttpResponseMessage> handler) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken) =>
            Task.FromResult(handler(request));
    }
}
