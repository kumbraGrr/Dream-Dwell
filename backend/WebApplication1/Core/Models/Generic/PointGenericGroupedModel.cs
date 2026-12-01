namespace Core.Models.Generic;

public class PointGenericGroupedModel
{
    public string Type { get; set; } = null!;
    public List<PointGenericConfigModel> Points { get; set; } = new List<PointGenericConfigModel>();
}
