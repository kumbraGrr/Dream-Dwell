using Core.Services.TransformService;
using GeoAPI.CoordinateSystems;
using GeoAPI.CoordinateSystems.Transformations;
using NetTopologySuite.Geometries;
using ProjNet.CoordinateSystems;
using ProjNet.CoordinateSystems.Transformations;
using Serilog;
using System.Security.Cryptography;

namespace Business.Services.Geom;
public static class TransformService
{
    private static IGeographicCoordinateSystem wgs84 = GeographicCoordinateSystem.WGS84;
    private static CoordinateSystemFactory csFactory = new CoordinateSystemFactory();
    private static ICoordinateSystem htrs96 = csFactory.CreateFromWkt("PROJCS[\"HTRS96 / Croatia TM\",GEOGCS[\"HTRS96\",DATUM[\"Croatian_Terrestrial_Reference_System\",SPHEROID[\"GRS 1980\",6378137,298.257222101],TOWGS84[0,0,0,0,0,0,0]],PRIMEM[\"Greenwich\",0,AUTHORITY[\"EPSG\",\"8901\"]],UNIT[\"degree\",0.0174532925199433,AUTHORITY[\"EPSG\",\"9122\"]],AUTHORITY[\"EPSG\",\"4761\"]],PROJECTION[\"Transverse_Mercator\"],PARAMETER[\"latitude_of_origin\",0],PARAMETER[\"central_meridian\",16.5],PARAMETER[\"scale_factor\",0.9999],PARAMETER[\"false_easting\",500000],PARAMETER[\"false_northing\",0],UNIT[\"metre\",1,AUTHORITY[\"EPSG\",\"9001\"]],AXIS[\"Easting\",EAST],AXIS[\"Northing\",NORTH],AUTHORITY[\"EPSG\",\"3765\"]]");
    private static ICoordinateTransformationFactory ctFactory = new CoordinateTransformationFactory();

    private static readonly ICoordinateTransformation _htrs96ToWgs84;
    private static readonly ICoordinateTransformation _wgs84ToHtrs96;

    static TransformService()
    {
        _htrs96ToWgs84 = ctFactory.CreateFromCoordinateSystems(htrs96, wgs84);
        _wgs84ToHtrs96 = ctFactory.CreateFromCoordinateSystems(wgs84, htrs96);
    }

    public static Point TransformHTRS96ToWgs84(Point mercatorPoint)
    {
        Log.Debug("Starting HTRS96 to WGS84 transformation for point X={X}, Y={Y}", mercatorPoint?.X, mercatorPoint?.Y);
        
        try
        {
            // Validate input coordinates
            if (mercatorPoint == null || double.IsNaN(mercatorPoint.X) || double.IsNaN(mercatorPoint.Y))
            {
                Log.Warning("Invalid input coordinates: Point={Point}", mercatorPoint);
                throw new ArgumentException("Invalid input coordinates");
            }

            Log.Debug("Input coordinates validated: X={X}, Y={Y}", mercatorPoint.X, mercatorPoint.Y);

            // Use cached transformation from HTRS96 to WGS84
            ICoordinateTransformation transform = _htrs96ToWgs84;
            Log.Debug("Coordinate transformation created successfully");

            // Transform the point
            double[] fromPoint = new double[] { mercatorPoint.X, mercatorPoint.Y };
            double[] toPoint = transform.MathTransform.Transform(fromPoint);
            
            Log.Debug("Transformation completed: Input=[{InputX}, {InputY}] -> Output=[{OutputX}, {OutputY}]", 
                fromPoint[0], fromPoint[1], toPoint[0], toPoint[1]);

            // Validate transformed coordinates
            if (double.IsNaN(toPoint[0]) || double.IsNaN(toPoint[1]) || 
                double.IsInfinity(toPoint[0]) || double.IsInfinity(toPoint[1]))
            {
                Log.Error("Transformation resulted in invalid coordinates: [{X}, {Y}]", toPoint[0], toPoint[1]);
                throw new InvalidOperationException("Transformation resulted in invalid coordinates");
            }

            // Return the transformed point
            var point = new Point(toPoint[0], toPoint[1]);
            point.SRID = 4326;

            Log.Debug("Transformation successful: Final point X={X}, Y={Y}, SRID={SRID}", point.X, point.Y, point.SRID);
            return point;
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Failed to transform HTRS96 to WGS84 for point X={X}, Y={Y}: {Message}", 
                mercatorPoint?.X, mercatorPoint?.Y, ex.Message);
            throw new InvalidOperationException($"Failed to transform HTRS96 to WGS84: {ex.Message}", ex);
        }
    }

    public static Point TransformWgs84ToHTRS96(Point wgs84Point)
    {
        // Use cached transformation from WGS84 to HTRS96
        ICoordinateTransformation transform = _wgs84ToHtrs96;

        // Transform the point
        double[] fromPoint = new double[] { wgs84Point.X, wgs84Point.Y };
        double[] toPoint = transform.MathTransform.Transform(fromPoint);

        // Return the transformed point
        var point = new Point(toPoint[0], toPoint[1]);
        point.SRID = 3765;
        return point;
    }

    /// <summary>
    /// Creates a circle polygon in HTRS96 (SRID 3765) with the given radius in meters.
    /// Used for radius-based coverage analysis (e.g. coverage % within 500m).
    /// </summary>
    public static Polygon CreateCircleHtrs96(double longitudeWgs84, double latitudeWgs84, int radiusMeters)
    {
        var wgs84Point = new Point(longitudeWgs84, latitudeWgs84);
        var htrs96Point = TransformWgs84ToHTRS96(wgs84Point);
        var circle = htrs96Point.Buffer(radiusMeters) as Polygon;
        if (circle != null)
            circle.SRID = 3765;
        return circle ?? throw new InvalidOperationException("Buffer did not return a Polygon.");
    }

    public static MultiPolygon TransformHTRS96ToWgs84(MultiPolygon mercatorPolygon)
    {
        Log.Debug("Starting HTRS96 to WGS84 transformation for MultiPolygon with {CoordinateCount} coordinates", mercatorPolygon.Coordinates.Length);
        
        try
        {
            // Use cached transformation from HTRS96 to WGS84
            ICoordinateTransformation transform = _htrs96ToWgs84;

            // Transform each polygon in the multipolygon
            var transformedPolygons = new List<Polygon>();
            
            for (int polyIndex = 0; polyIndex < mercatorPolygon.NumGeometries; polyIndex++)
            {
                var polygon = mercatorPolygon.GetGeometryN(polyIndex) as Polygon;
                if (polygon == null) continue;
                
                Log.Debug("Transforming polygon {PolyIndex} with {CoordinateCount} coordinates", polyIndex, polygon.Coordinates.Length);
                
                // Transform coordinates in pairs (X, Y)
                var coordinates = polygon.Coordinates;
                var transformedCoords = new List<Coordinate>();
                
                for (int i = 0; i < coordinates.Length; i++)
                {
                    var coord = coordinates[i];
                    var fromPoint = new double[] { coord.X, coord.Y };
                    var toPoint = transform.MathTransform.Transform(fromPoint);

                    // Skip individual NaN/Infinity coordinates but do NOT use continue —
                    // skipping the closing coordinate would de-close the ring.
                    if (double.IsNaN(toPoint[0]) || double.IsNaN(toPoint[1]) ||
                        double.IsInfinity(toPoint[0]) || double.IsInfinity(toPoint[1]))
                    {
                        Log.Warning("Transformation resulted in invalid coordinates for polygon {PolyIndex}, coordinate {CoordIndex}: [{X}, {Y}]",
                            polyIndex, i, toPoint[0], toPoint[1]);
                        // Substitute previous valid coordinate to preserve ring structure
                        if (transformedCoords.Count > 0)
                            transformedCoords.Add(new Coordinate(transformedCoords[transformedCoords.Count - 1]));
                        continue;
                    }

                    transformedCoords.Add(new Coordinate(toPoint[0], toPoint[1]));
                }

                // LinearRing requires an explicitly closed ring (first == last).
                // Ensure closure regardless of whether the source ring was open or
                // whether an invalid closing coordinate was substituted above.
                if (transformedCoords.Count > 0 &&
                    !transformedCoords[0].Equals2D(transformedCoords[transformedCoords.Count - 1]))
                {
                    transformedCoords.Add(new Coordinate(transformedCoords[0]));
                }

                if (transformedCoords.Count >= 4) // LinearRing needs at least 4 coords (3 unique + closing)
                {
                    var linearRing = new LinearRing(transformedCoords.ToArray());
                    var transformedPolygon = new Polygon(linearRing);
                    transformedPolygon.SRID = 4326;
                    transformedPolygons.Add(transformedPolygon);
                    
                    Log.Debug("Successfully transformed polygon {PolyIndex} with {CoordinateCount} coordinates", polyIndex, transformedCoords.Count);
                }
                else
                {
                    Log.Warning("Polygon {PolyIndex} has insufficient valid coordinates after transformation (need ≥4, got {Count})", polyIndex, transformedCoords.Count);
                }
            }
            
            if (transformedPolygons.Count == 0)
            {
                Log.Error("No valid polygons after transformation");
                throw new InvalidOperationException("No valid polygons after transformation");
            }
            
            var multiPolygon = new MultiPolygon(transformedPolygons.ToArray());
            multiPolygon.SRID = 4326;
            
            Log.Debug("Successfully transformed MultiPolygon with {PolygonCount} polygons", transformedPolygons.Count);
            return multiPolygon;
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Failed to transform MultiPolygon from HTRS96 to WGS84: {Message}", ex.Message);
            throw new InvalidOperationException($"Failed to transform MultiPolygon from HTRS96 to WGS84: {ex.Message}", ex);
        }
    }

    public static MultiPolygon TransformWgs84ToHTRS96(MultiPolygon wgs84Polygon)
    {
        // Use cached transformation from WGS84 to HTRS96
        ICoordinateTransformation transform = _wgs84ToHtrs96;

        var transformedPolygons = new List<Polygon>();

        for (int polyIndex = 0; polyIndex < wgs84Polygon.NumGeometries; polyIndex++)
        {
            var poly = wgs84Polygon.GetGeometryN(polyIndex) as Polygon;
            if (poly == null) continue;

            var coordinates = poly.Coordinates;
            var transformedCoords = new List<Coordinate>();

            foreach (var coord in coordinates)
            {
                var fromPoint = new double[] { coord.X, coord.Y };
                var toPoint = transform.MathTransform.Transform(fromPoint);
                transformedCoords.Add(new Coordinate(toPoint[0], toPoint[1]));
            }

            // Ensure ring is closed
            if (transformedCoords.Count > 0 &&
                (transformedCoords[0].X != transformedCoords[transformedCoords.Count - 1].X ||
                 transformedCoords[0].Y != transformedCoords[transformedCoords.Count - 1].Y))
            {
                transformedCoords.Add(new Coordinate(transformedCoords[0].X, transformedCoords[0].Y));
            }

            var linearRing = new LinearRing(transformedCoords.ToArray());
            var transformedPoly = new Polygon(linearRing);
            transformedPoly.SRID = 3765;
            transformedPolygons.Add(transformedPoly);
        }

        var multiPolygon = new MultiPolygon(transformedPolygons.ToArray());
        multiPolygon.SRID = 3765;
        return multiPolygon;
    }

    public static Polygon TransformHTRS96ToWgs84(Polygon mercatorPolygon)
    {
        Log.Debug("Starting HTRS96 to WGS84 transformation for Polygon with {CoordinateCount} coordinates", mercatorPolygon.Coordinates.Length);
        
        try
        {
            // Use cached transformation from HTRS96 to WGS84
            ICoordinateTransformation transform = _htrs96ToWgs84;

            // Transform the polygon coordinates
            var coordinates = mercatorPolygon.Boundary.Coordinates;
            var transformedCoords = new List<Coordinate>();

            foreach (var coord in coordinates)
            {
                var fromPoint = new double[] { coord.X, coord.Y };
                var toPoint = transform.MathTransform.Transform(fromPoint);
                
                // Validate transformed coordinates
                if (double.IsNaN(toPoint[0]) || double.IsNaN(toPoint[1]) || 
                    double.IsInfinity(toPoint[0]) || double.IsInfinity(toPoint[1]))
                {
                    Log.Warning("Transformation resulted in invalid coordinates: [{X}, {Y}]", toPoint[0], toPoint[1]);
                    continue;
                }
                
                transformedCoords.Add(new Coordinate(toPoint[0], toPoint[1]));
            }
            
            if (transformedCoords.Count < 3)
            {
                Log.Error("Polygon has insufficient valid coordinates after transformation: {Count}", transformedCoords.Count);
                throw new InvalidOperationException("Polygon has insufficient valid coordinates after transformation");
            }
            
            // Close the ring if not already closed
            if (transformedCoords.Count > 0 && 
                (transformedCoords[0].X != transformedCoords[transformedCoords.Count - 1].X ||
                 transformedCoords[0].Y != transformedCoords[transformedCoords.Count - 1].Y))
            {
                transformedCoords.Add(new Coordinate(transformedCoords[0].X, transformedCoords[0].Y));
            }

            var linearRing = new LinearRing(transformedCoords.ToArray());
            var polygon = new Polygon(linearRing);
            polygon.SRID = 4326;
            
            Log.Debug("Successfully transformed Polygon with {CoordinateCount} coordinates", transformedCoords.Count);
            return polygon;
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Failed to transform Polygon from HTRS96 to WGS84: {Message}", ex.Message);
            throw new InvalidOperationException($"Failed to transform Polygon from HTRS96 to WGS84: {ex.Message}", ex);
        }
    }

    public static Polygon TransformWgs84ToHTRS96(Polygon wgs84Polygon)
    {
        // Use cached transformation from WGS84 to HTRS96
        ICoordinateTransformation transform = _wgs84ToHtrs96;

        // Boundary.Coordinates already returns a closed ring (first == last)
        List<double[]> polygonCoords = wgs84Polygon.Boundary.Coordinates.Select(c => new double[] { c.X, c.Y }).ToList();

        var transformedCoords = new List<double[]>();

        foreach (var polygonCoord in polygonCoords)
        {
            transformedCoords.Add(transform.MathTransform.Transform(polygonCoord));
        }

        // Return the transformed polygon
        var coordinates = new List<Coordinate>();

        for (int i = 0; i < transformedCoords.Count; i++)
        {
            coordinates.Add(new Coordinate(transformedCoords[i][0], transformedCoords[i][1]));
        }

        // Do NOT add closing coordinate again — Boundary.Coordinates already closes the ring

        var arrayCoordinates = coordinates.ToArray();
        var linearRing = new LinearRing(arrayCoordinates);

        var polygon = new Polygon(linearRing);
        polygon.SRID = 3765;

        return polygon;
    }

    public static MultiLineString TransformHTRS96ToWgs84(MultiLineString mercatorPolyline)
    {
        // Use cached transformation from HTRS96 to WGS84
        ICoordinateTransformation transform = _htrs96ToWgs84;

        // Transform the polyline
        List<double[]> polygonCoords = mercatorPolyline.Coordinates.Select(c => new double[] { c.X, c.Y }).ToList();

        var transformedCoords = new List<double[]>();

        foreach (var polygonCoord in polygonCoords)
        {
            transformedCoords.Add(transform.MathTransform.Transform(polygonCoord));
        }

        // Return the transformed polyline (correct order: [0]=X/lon, [1]=Y/lat)
        var coordinates = new List<Coordinate>();

        for (int i = 0; i < transformedCoords.Count; i++)
        {
            coordinates.Add(new Coordinate(transformedCoords[i][0], transformedCoords[i][1]));
        }

        var arrayCoordinates = coordinates.ToArray();
        var linearRing = new LineString(arrayCoordinates);

        var polyline = new MultiLineString(new LineString[1] { linearRing });
        polyline.SRID = 4326;

        return polyline;
    }

    public static MultiLineString TransformWgs84ToHTRS96(MultiLineString wgs84Polyline)
    {
        // Use cached transformation from WGS84 to HTRS96
        ICoordinateTransformation transform = _wgs84ToHtrs96;

        // Transform the polygon
        List<double[]> polylineCoords = wgs84Polyline.Coordinates.Select(c => new double[] { c.X, c.Y }).ToList();

        var transformedCoords = new List<double[]>();

        foreach (var polygonCoord in polylineCoords)
        {
            transformedCoords.Add(transform.MathTransform.Transform(polygonCoord));
        }

        // Return the transformed polygon
        var coordinates = new List<Coordinate>();

        for (int i = 0; i < transformedCoords.Count; i++)
        {
            coordinates.Add(new Coordinate(transformedCoords[i][0], transformedCoords[i][1]));
        }

        var arrayCoordinates = coordinates.ToArray();
        var linearRing = new LineString(arrayCoordinates);

        var polyline = new MultiLineString(new LineString[1] { linearRing });
        polyline.SRID = 3765;

        return polyline;
    }
}
