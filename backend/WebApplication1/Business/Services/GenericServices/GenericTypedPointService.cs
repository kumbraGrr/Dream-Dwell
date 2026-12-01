using Business.Services.Geom;
using Core.Geo;
using Core.Infrastructure.External.Interface;
using Core.Infrastructure.External.Routing.Valhalla.Matrix;
using Core.Infrastructure.Repositories.Generic;
using Core.Services.DataServices;
using Core.Services.TransformService;
using NetTopologySuite.Geometries;

namespace Business.Services.GenericServices;
public class GenericTypedPointService<T> : IGenericTypedPointService<T> where T : class, IPointGeom, IEntityType
{
    private readonly ITypedRadiusService<T> _typedRadiusService;
    private readonly IRoutingClient _routingClient;

    public GenericTypedPointService(
        ITypedRadiusService<T> typedRadiusService,
        IRoutingClient routingClient
        )
    {
        _typedRadiusService = typedRadiusService;
        _routingClient = routingClient;
    }

    public async Task<T?> GetClosestTypedWithinDistance<TType>(Coordinate coordinate, double radius, int type)
    {
        // Mercator point
        var location = new Point(coordinate);

        // Transform to HTRS96 coordinates 
        var htrsCoordinate = TransformService.TransformWgs84ToHTRS96(location);

        var points = await _typedRadiusService.TryToFindClosestTypedWithinMaxDistance(htrsCoordinate, radius, type);

        if (points.Count == 0)
            return null;

        var transformedPoints = points.Select(x =>
        {
            var geom = TransformService.TransformHTRS96ToWgs84(x.Geom);
            x.Geom = geom;
            return x;
        }).ToList();

        var source = new CoordinateModel
        {
            Lon = coordinate.X,
            Lat = coordinate.Y
        };

        var targets = transformedPoints.Select(x => new CoordinateModel
        {
            Lon = x.Geom.X,
            Lat = x.Geom.Y
        }).ToList();

        var matrixBusStations = await _routingClient.MatrixAsync(new List<CoordinateModel>() { source }, targets,
        "auto");

        if (matrixBusStations.SourcesToTargets.Count == 0)
            return null;

        var matrixBusStationsFirst = matrixBusStations.SourcesToTargets.First();

        var nullValues = matrixBusStationsFirst.FindAll(x => x.Distance == null);

        foreach (var nullValue in nullValues)
        {
            var route = await _routingClient.RouteAsync(
                new List<CoordinateModel>() { new CoordinateModel(source.Lat, source.Lon),
                   new CoordinateModel(targets[nullValue.ToIndex].Lat, targets[nullValue.ToIndex].Lon) },
                "auto");

            var sourceToTarget = new SourcesToTarget
            {
                FromIndex = nullValue.FromIndex,
                ToIndex = nullValue.ToIndex,
                Distance = route.Trip.Summary.Length,
                Time = (int)route.Trip.Summary.Time
            };

            matrixBusStationsFirst[nullValue.ToIndex] = sourceToTarget;
        }

        var closestPoint = matrixBusStations.SourcesToTargets.FirstOrDefault()?.MinBy(x => x.Distance);

        if (closestPoint == null)
            return null;

        return points[closestPoint.ToIndex];
    }

    public async Task<List<T>> GetTypedWithinDistance<TType>(Coordinate coordinate, double radius, int type)
    { 
        // Mercator point
        var location = new Point(coordinate);

        // Transform to HTRS96 coordinates 
        var htrsCoordinate = TransformService.TransformWgs84ToHTRS96(location);

        var points = await _typedRadiusService.GetTypedWithinDistance(htrsCoordinate, radius, type);

        if (points.Count == 0)
            return new List<T>();

        var bustStationsTransformed = points.Select(x =>
        {
            var geom = TransformService.TransformHTRS96ToWgs84(x.Geom);
            x.Geom = geom;
            return x;
        }).ToList();

        var source = new CoordinateModel
        {
            Lon = coordinate.X,
            Lat = coordinate.Y
        };

        var targets = bustStationsTransformed.Select(x => new CoordinateModel
        {
            Lon = x.Geom.X,
            Lat = x.Geom.Y
        }).ToList();

        var matrixBusStations = await _routingClient.MatrixAsync(new List<CoordinateModel>() { source }, targets,
        "auto");

        if (matrixBusStations.SourcesToTargets.Count == 0)
            return new List<T>();

        var matrixBusStationsFirst = matrixBusStations.SourcesToTargets.First();

        // Use null sentinel to match GetClosestTypedWithinDistance
        var nullValues = matrixBusStationsFirst.FindAll(x => x.Distance == null);

        foreach (var nullValue in nullValues)
        {
            var route = await _routingClient.RouteAsync(
                new List<CoordinateModel>() { new CoordinateModel(source.Lat, source.Lon),
                   new CoordinateModel(targets[nullValue.ToIndex].Lat, targets[nullValue.ToIndex].Lon) },
                "auto");

            var sourceToTarget = new SourcesToTarget
            {
                FromIndex = nullValue.FromIndex,
                ToIndex = nullValue.ToIndex,
                Distance = route.Trip.Summary.Length,
                Time = (int)route.Trip.Summary.Time
            };

            matrixBusStationsFirst[nullValue.ToIndex] = sourceToTarget;
        }

        var matrixRow = matrixBusStations.SourcesToTargets.FirstOrDefault();

        if (matrixRow == null)
            return points;

        // Sort points by routing distance (ascending); unreachable entries (null) go to the end
        var sortedPoints = points
            .Select((p, i) =>
            {
                var entry = matrixRow.Count > i ? matrixRow[i] : null;
                var dist = entry?.Distance ?? double.MaxValue;
                return (Item: p, Distance: dist);
            })
            .OrderBy(x => x.Distance)
            .Select(x => x.Item)
            .ToList();

        return sortedPoints;
    }
}
