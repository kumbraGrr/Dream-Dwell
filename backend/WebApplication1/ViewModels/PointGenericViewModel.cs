using Core.Models.Generic;

namespace DreamDwell.ViewModels;

public class PointGenericViewModel
{
    public string TableName { get; set; } = null!;
    public List<string> ColumnNames { get; set; } = null!;
    public List<PointGenericConfigModel> PointGenericModel { get; set; } = null!;
    public string Image { get; set; } = null!;
}
