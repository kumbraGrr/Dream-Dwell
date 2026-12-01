using Newtonsoft.Json;

namespace Infrastructure.External.Geocoding.Models;
public class GeoCodingResponse
{
    [JsonProperty("place_id")]
    public int PlaceId { get; set; }

    [JsonProperty("licence")]
    public string Licence { get; set; } = null!;

    [JsonProperty("osm_type")]
    public string OsmType { get; set; } = null!;

    [JsonProperty("osm_id")]
    public long OsmId { get; set; }

    [JsonProperty("boundingbox")]
    public List<string> BoundingBox { get; set; } = null!;

    [JsonProperty("lat")]
    public double Latitude { get; set; }

    [JsonProperty("lon")]
    public double Longitude { get; set; }

    [JsonProperty("display_name")]
    public string DisplayName { get; set; } = null!;

    [JsonProperty("extratags")]
    public IDictionary<string, string> ExtraTags { get; set; } = null!;

    [JsonProperty("namedetails")]
    public IDictionary<string, string> NameDetails { get; set; } = null!;

    [JsonProperty("address")]
    public AddressResult Address { get; set; } = null!;

    [JsonProperty("class")]
    public string Class { get; set; } = null!;

    [JsonProperty("importance")]
    public double Importance { get; set; }

    [JsonProperty("icon")]
    public string Icon { get; set; } = null!;

    [JsonProperty("category")]
    public string Category { get; set; } = null!;

    [JsonProperty("type")]
    public string Type { get; set; } = null!;

    [JsonProperty("addresstype")]
    public string AddressType { get; set; } = null!;

    [JsonProperty("place_rank")]
    public int PlaceRank { get; set; }

    [JsonProperty("geojson")]
    public string GeoJson { get; set; } = null!;

    [JsonProperty("geokml")]
    public string GeoKml { get; set; } = null!;

    [JsonProperty("svg")]
    public string Svg { get; set; } = null!;

    [JsonProperty("geotext")]
    public string GeoText { get; set; } = null!;
}
