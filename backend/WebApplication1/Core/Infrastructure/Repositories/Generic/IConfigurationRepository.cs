using Core.Infrastructure.Data.Models;

namespace Core.Infrastructure.Repositories.Generic;
public interface IConfigurationRepository
{

    Task<List<ConfigurationModel>> GetAllTyped();

    Task<List<ConfigurationModel>> GetAllTypedPoints();

    Task<List<ConfigurationModel>> GetAllTypedPolygonPoints();

    Task<List<ConfigurationModel>> GetAllTypedLines();

    Task<List<ConfigurationModel>> GetAllTypedAreas();

    Task<ConfigurationModel?> GetTypedById(int id);

    Task<ConfigurationModel> AddTyped(ConfigurationModel config);

    Task<ConfigurationModel?> UpdateTyped(int id, ConfigurationModel config);

    Task<bool> DeleteTyped(int id);

    Task<List<Icons>> GetAllIcons();

    Task<List<Categories>> GetAllCategories();

    // Category CRUD
    Task<Categories> AddCategory(Categories category);
    Task<Categories?> UpdateCategory(int id, Categories category);
    Task<bool> DeleteCategory(int id);

    // Icon CRUD
    Task<Icons> AddIcon(Icons icon);
    Task<Icons?> UpdateIcon(int id, Icons icon);
    Task<bool> DeleteIcon(int id);
}
