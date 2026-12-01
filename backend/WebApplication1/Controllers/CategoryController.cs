using Core.Infrastructure.Data.Models;
using Core.Services.DataServices;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Serilog;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
[Authorize]
public class CategoryController : ControllerBase
{
    private readonly IConfigurationService _configurationService;

    public CategoryController(IConfigurationService configurationService)
    {
        _configurationService = configurationService;
    }

    /// <summary>
    /// Get all categories
    /// </summary>
    /// <returns>List of all categories</returns>
    [HttpGet]
    public async Task<ActionResult<List<Categories>>> GetAll()
    {
        try
        {
            var categories = await _configurationService.GetAllCategories();
            return Ok(categories);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting all categories");
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Get category by ID
    /// </summary>
    /// <param name="id">Category ID</param>
    /// <returns>Category with specified ID</returns>
    [HttpGet("{id}")]
    public async Task<ActionResult<Categories>> GetById(int id)
    {
        try
        {
            var categories = await _configurationService.GetAllCategories();
            var category = categories.FirstOrDefault(c => c.Id == id);
            
            if (category == null)
            {
                return NotFound($"Category with ID {id} not found");
            }

            return Ok(category);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting category with ID {CategoryId}", id);
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Create new category
    /// </summary>
    /// <param name="category">Category to create</param>
    /// <returns>Created category</returns>
    [HttpPost]
    public async Task<ActionResult<Categories>> Create([FromBody] Categories category)
    {
        try
        {
            if (category == null)
            {
                return BadRequest("Category data is required");
            }

            if (string.IsNullOrWhiteSpace(category.Name))
            {
                return BadRequest("Category name is required");
            }

            // Ensure database generates the identity value
            category.Id = 0;
            var created = await _configurationService.CreateCategory(category);
            return CreatedAtAction(nameof(GetById), new { id = created.Id }, created);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error creating category");
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Update existing category
    /// </summary>
    /// <param name="id">Category ID</param>
    /// <param name="category">Updated category</param>
    /// <returns>Updated category</returns>
    [HttpPut("{id}")]
    public async Task<ActionResult<Categories>> Update(int id, [FromBody] Categories category)
    {
        try
        {
            if (category == null)
            {
                return BadRequest("Category data is required");
            }

            if (string.IsNullOrWhiteSpace(category.Name))
            {
                return BadRequest("Category name is required");
            }

            if (id != category.Id)
            {
                return BadRequest("ID mismatch between URL and request body");
            }

            var updated = await _configurationService.UpdateCategory(id, category);
            if (updated == null)
            {
                return NotFound($"Category with ID {id} not found");
            }
            return Ok(updated);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error updating category with ID {CategoryId}", id);
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Delete category
    /// </summary>
    /// <param name="id">Category ID</param>
    /// <returns>Success status</returns>
    [HttpDelete("{id}")]
    public async Task<ActionResult> Delete(int id)
    {
        try
        {
            var deleted = await _configurationService.DeleteCategory(id);
            if (!deleted)
            {
                return NotFound($"Category with ID {id} not found");
            }
            return NoContent();
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error deleting category with ID {CategoryId}", id);
            return StatusCode(500, "Internal server error");
        }
    }
}
