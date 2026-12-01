using Newtonsoft.Json;

namespace Infrastructure.External.Geocoding.Models;
public class AddressResult
{
    [JsonProperty("house_number")]
    public string HouseNumber { get; set; } = null!;

    [JsonProperty("road")]
    public string Road { get; set; } = null!;

    [JsonProperty("suburb")]
    public string Suburb { get; set; } = null!;

    [JsonProperty("city")]
    public string City { get; set; } = null!;

    [JsonProperty("county")]
    public string County { get; set; } = null!;

    [JsonProperty("state")]
    public string State { get; set; } = null!;

    [JsonProperty("postcode")]
    public string Postcode { get; set; } = null!;

    [JsonProperty("country")]
    public string Country { get; set; } = null!;

    [JsonProperty("country_code")]
    public string CountryCode { get; set; } = null!;

    [JsonProperty("region")]
    public string Region { get; set; } = null!;

    [JsonProperty("village")]
    public string Village { get; set; } = null!;

    [JsonProperty("town")]
    public string Town { get; set; } = null!;

    [JsonProperty("pedestrian")]
    public string Pedestrian { get; set; } = null!;

    [JsonProperty("hamlet")]
    public string Hamlet { get; set; } = null!;

    [JsonProperty("neighborhood")]
    public string Neighbourhood { get; set; } = null!;

    [JsonProperty("city_district")]
    public string StateDistrict { get; set; } = null!;
}
