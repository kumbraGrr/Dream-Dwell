using Core.Geo;

namespace Core.Services.TransformService;
public interface IIsochroneService
{
    /// <summary>
    /// Pedestrian isochrone contours (5/10/15/30 min) paired with their duration.
    /// </summary>
    Task<List<IsochroneContourPolygon>> GetPedestrianIsochroneContours(CoordinateModel coordinate);

    /// <summary>
    /// Car isochrone contours (5/10/15 min) paired with their duration.
    /// </summary>
    Task<List<IsochroneContourPolygon>> GetCarIsochroneContours(CoordinateModel coordinate);
}
