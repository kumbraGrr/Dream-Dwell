using Core.Geo;
using Core.Infrastructure.External.Routing.Valhalla;
using Core.Infrastructure.External.Routing.Valhalla.Isochrone;
using Core.Infrastructure.External.Routing.Valhalla.Matrix;
using Core.Infrastructure.External.Routing.Valhalla.Route;
using NetTopologySuite.Geometries;

namespace Core.Infrastructure.External.Interface;
public interface IRoutingClient
{
    /// <summary>
    /// Route request
    /// </summary>
    /// <param name="request"></param>
    /// <returns></returns>
    Task<RouteResponse> RouteAsync(List<CoordinateModel> locations, string costing);

    /// <summary>
    /// Matrix request
    /// </summary>
    /// <param name="request"></param>
    /// <returns></returns>
    Task<MatrixResponse> MatrixAsync(List<CoordinateModel> locations, List<CoordinateModel> tragets, string costing);

    /// <summary>
    /// Isochrone request
    /// </summary>
    /// <param name="location"></param>
    /// <param name="costing"></param>
    /// <param name="times"></param>
    /// <returns></returns>
    Task<IsochroneResponse> IsochroneAsync(CoordinateModel location, string costing, List<double> times);

}
