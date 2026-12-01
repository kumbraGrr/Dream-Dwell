using NetTopologySuite.Geometries;

namespace Core.Services.TransformService;
public interface ITransformService
{
    /// <summary>
    /// Transfomrs point from mercator to htrs96
    /// </summary>
    /// <param name="mercatorPoint"></param>
    /// <returns></returns>
    Point TransformWgs84ToHTRS96(Point mercatorPoint);

    /// <summary>
    /// Transfomrs point from mercator to htrs96
    /// </summary>
    /// <param name="mercatorPoint"></param>
    /// <returns></returns>
    Point TransformHTRS96ToWgs84(Point mercatorPoint);

    /// <summary>
    /// Transfomrs polygon from mercator to htrs96
    /// </summary>
    /// <param name="mercatorPolygon"></param>
    /// <returns></returns>
    Polygon TransformHTRS96ToWgs84(Polygon mercatorPolygon);

    /// <summary>
    /// Transfomrs polygon from mercator to htrs96
    /// </summary>
    /// <param name="wgs84Polygon"></param>
    /// <returns></returns>
    Polygon TransformWgs84ToHTRS96(Polygon wgs84Polygon);

    /// <summary>
    /// Transfomrs polygon from mercator to htrs96
    /// </summary>
    /// <param name="mercatorPolygon"></param>
    /// <returns></returns>
    MultiPolygon TransformHTRS96ToWgs84(MultiPolygon mercatorPolygon);

    /// <summary>
    /// Transfomrs polygon from mercator to htrs96
    /// </summary>
    /// <param name="wgs84Polygon"></param>
    /// <returns></returns>
    MultiPolygon TransformWgs84ToHTRS96(MultiPolygon wgs84Polygon);

    /// <summary>
    /// Transfomrs polyline from mercator to htrs96
    /// </summary>
    /// <param name="mercatorPolygon"></param>
    /// <returns></returns>
    MultiLineString TransformHTRS96ToWgs84(MultiLineString mercatorPolygon);

    /// <summary>
    /// Transfomrs polyline from mercator to htrs96
    /// </summary>
    /// <param name="wgs84Polygon"></param>
    /// <returns></returns>
    MultiLineString TransformWgs84ToHTRS96(MultiLineString wgs84Polygon);
}
