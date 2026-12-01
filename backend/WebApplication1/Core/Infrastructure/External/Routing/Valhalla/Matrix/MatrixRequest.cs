using Core.Geo;

namespace Core.Infrastructure.External.Routing.Valhalla.Matrix;
public record class MatrixRequest
{
    public List<CoordinateModel> Sources { get; set; }
    public List<CoordinateModel> Targets { get; set; }
    public string Costing { get; set; }

    public MatrixRequest(List<CoordinateModel> sources, List<CoordinateModel> targets, string costing)
    {
        Sources = sources;
        Targets = targets;
        Costing = costing;
    }
}
