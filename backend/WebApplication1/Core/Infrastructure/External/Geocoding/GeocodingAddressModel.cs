namespace Core.Infrastructure.External.Geocoding;
public class GeocodingAddressModel
{
    public string StreetName { get; set; } = null!;
    public string HouseNumber { get; set; } = null!;
    public string City { get; set; } = null!;
    public string PostalCode { get; set; } = null!;
    public string Country { get; set; } = null!;
}
