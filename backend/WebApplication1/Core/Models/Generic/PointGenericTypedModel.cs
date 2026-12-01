namespace Core.Models.Generic
{
    public class PointGenericTypedModel
    {
        public string TableName { get; set; } = null!;
        public List<PointGenericConfigTypedModel> Points { get; set; } = null!;
    }
}
