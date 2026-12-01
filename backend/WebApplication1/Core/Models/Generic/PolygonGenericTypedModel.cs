namespace Core.Models.Generic
{
    public class PolygonGenericTypedModel
    {
        public string TableName { get; set; } = null!;
        public List<PolygonGenericConfigTypedModel> Polygons { get; set; } = null!;
    }
}

