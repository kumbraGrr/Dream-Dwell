using System.Collections.Generic;

namespace Core.Infrastructure.Data.Models;

public class Icons()
{
    public int Id { get; set; }
    public string Image { get; set; } = string.Empty;
    public ICollection<ConfigurationModel> ConfigurationModels { get; set; } = new List<ConfigurationModel>();
}
