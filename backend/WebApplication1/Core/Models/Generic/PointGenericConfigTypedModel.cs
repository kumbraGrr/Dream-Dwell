using NetTopologySuite.Geometries;

namespace Core.Models.Generic;
public class PointGenericConfigTypedModel
{
    public int Id { get; set; }
    public Point Geometry { get; set; } = null!;
    public List<string> ColumnValues { get; set; } = new List<string>();
    public string Type { get; set; } = null!;
}
