using Infrastructure.External.Geocoding.Models;

namespace Core.Infrastructure.External.Geocoding.Nominatim;
public static class NominatimExtensions
{
    public static string GetCity(this AddressResult address)
    {
        if (!string.IsNullOrEmpty(address.City))
        {
            return address.City;
        }
        else if (!string.IsNullOrEmpty(address.Town))
        {
            return address.Town;
        }
        else if (!string.IsNullOrEmpty(address.Village))
        {
            return address.Village;
        }
        else if (!string.IsNullOrEmpty(address.Hamlet))
        {
            return address.Hamlet;
        }
        else if (!string.IsNullOrEmpty(address.Suburb))
        {
            return address.Suburb;
        }
        else
        {
            return string.Empty;
        }
    }
}
