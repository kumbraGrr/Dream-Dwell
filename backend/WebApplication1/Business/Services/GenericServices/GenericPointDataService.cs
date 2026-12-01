using Business.Services.Geom;
using Core.Geo;
using Core.Infrastructure.External.Interface;
using Core.Infrastructure.External.Routing.Valhalla.Matrix;
using Core.Infrastructure.Repositories.Generic;
using Core.Services.DataServices;
using Core.Services.TransformService;
using NetTopologySuite.Geometries;

namespace Business.Services.GenericServices;
public class GenericPointDataService<T> : IGenericPointDataService<T> where T : class, IPointGeom
{
    private readonly IRadiusService<T> _radiusService;
    private readonly IRoutingClient _routingClient;

    public GenericPointDataService(
        IRadiusService<T> radiusService,
        IRoutingClient routingClient
        )
    {
        _radiusService = radiusService;
        _routingClient = routingClient;
    }

    public async Task<T?> GetClosestWithinDistance(Coordinate coordinate, double radius)
    {
        // Mercator point
        var location = new Point(coordinate);

        // Transform to HTRS96 coordinates 
        var htrsCoordinate = TransformService.TransformWgs84ToHTRS96(location);

        var points = await _radiusService.TryToFindClosestWithinMaxDistance(htrsCoordinate, radius);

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
        "pedestrian");

        if (matrixBusStations.SourcesToTargets.Count == 0)
            return null;

        var matrixBusStationsFirst = matrixBusStations.SourcesToTargets.First();

        var nullValues = matrixBusStationsFirst.FindAll(x => x.Distance == int.MaxValue);

        foreach(var nullValue in nullValues)
        {
           var route = await _routingClient.RouteAsync(
               new List<CoordinateModel>() { new CoordinateModel(source.Lat, source.Lon),
                   new CoordinateModel(targets[nullValue.ToIndex].Lat, targets[nullValue.ToIndex].Lon) },
               "pedestrian");

            var sourceToTarget = new SourcesToTarget
            {
                FromIndex = nullValue.FromIndex,
                ToIndex = nullValue.ToIndex,
                Distance = route.Trip.Summary.Length,
                Time = (int)route.Trip.Summary.Time
            };

            matrixBusStationsFirst[nullValue.ToIndex] = sourceToTarget;
        }

        var closestPoint = matrixBusStationsFirst.MinBy(x => x.Distance);

        if (closestPoint == null)
            return null;

        return points[closestPoint.ToIndex];
    }

    public async Task<List<T>> GetWithinDistance(Coordinate coordinate, double radius)
    {
        // Mercator point
        var location = new Point(coordinate);

        // Transform to HTRS96 coordinates 
        var htrsCoordinate = TransformService.TransformWgs84ToHTRS96(location);

        var points = await _radiusService.GetWithinDistance(htrsCoordinate, radius);

        if (points.Count == 0)
            return new List<T>();

        var bustStationsTransformed = points.Select(x =>
        {
            var geom = TransformService.TransformHTRS96ToWgs84(x.Geom);
            x.Geom = geom;
            return x;
        }).ToList();

        var matrixBusStations = await _routingClient.MatrixAsync(new List<CoordinateModel>
        {
            new CoordinateModel
            {
                Lon = coordinate.X,
                Lat = coordinate.Y
            }
        }, bustStationsTransformed.Select(x => new CoordinateModel
        {
            Lon = x.Geom.X,
            Lat = x.Geom.Y
        }).ToList(),
        "auto");

        var matrixRow = matrixBusStations.SourcesToTargets.FirstOrDefault();

        if (matrixRow == null)
            return points;

        // Sort points by routing distance (ascending); unreachable entries (int.MaxValue) go to the end
        var sortedPoints = points
            .Select((p, i) =>
            {
                var entry = matrixRow.Count > i ? matrixRow[i] : null;
                var dist = entry?.Distance ?? int.MaxValue;
                return (Item: p, Distance: dist);
            })
            .OrderBy(x => x.Distance)
            .Select(x => x.Item)
            .ToList();

        return sortedPoints;
    }
}
