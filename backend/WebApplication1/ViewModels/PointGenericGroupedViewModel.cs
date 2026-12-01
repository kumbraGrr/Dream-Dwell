using Core.Models.Generic;

namespace DreamDwell.ViewModels;

public class PointGenericGroupedViewModel
{
    public string TableName { get; set; } = null!;
    public List<string> ColumnNames { get; set; } = null!;
    public List<PointGenericGroupedModel> GroupedPoints { get; set; } = null!;
    public string Image { get; set; } = null!;
}
