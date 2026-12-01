using Core.Geo;
using Core.Infrastructure.External.Routing.TomTom;

namespace Core.Infrastructure.External.Interface;

public interface ITomTomRoutingClient
{
    /// <param name="departAt">
    /// <c>null</c> = sada. Za „08:00 na adresi" koristi
    /// <see cref="DepartureTime.LocalWallClock"/> — v. <see cref="DepartureTime"/>
    /// zašto se zidni sat ne smije pretvarati u UTC na serveru.
    /// </param>
    Task<TomTomCarRouteResponse> CalculateCarRouteAsync(
        List<CoordinateModel> locations,
        DepartureTime? departAt = null,
        CancellationToken cancellationToken = default);
}
