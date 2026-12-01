using Core.Infrastructure.Data.Models;
using Core.Services.DataServices;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Serilog;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
[Authorize]
public class IconController : ControllerBase
{
    private readonly IConfigurationService _configurationService;

    public IconController(IConfigurationService configurationService)
    {
        _configurationService = configurationService;
    }

    /// <summary>
    /// Get all icons
    /// </summary>
    /// <returns>List of all icons</returns>
    [HttpGet]
    public async Task<ActionResult<List<Icons>>> GetAll()
    {
        try
        {
            var icons = await _configurationService.GetAllIcons();
            return Ok(icons);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting all icons");
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Get icon by ID
    /// </summary>
    /// <param name="id">Icon ID</param>
    /// <returns>Icon with specified ID</returns>
    [HttpGet("{id}")]
    public async Task<ActionResult<Icons>> GetById(int id)
    {
        try
        {
            var icons = await _configurationService.GetAllIcons();
            var icon = icons.FirstOrDefault(i => i.Id == id);
            
            if (icon == null)
            {
                return NotFound($"Icon with ID {id} not found");
            }

            return Ok(icon);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error getting icon with ID {IconId}", id);
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Create new icon
    /// </summary>
    /// <param name="icon">Icon to create</param>
    /// <returns>Created icon</returns>
    [HttpPost]
    public async Task<ActionResult<Icons>> Create([FromBody] Icons icon)
    {
        try
        {
            if (icon == null)
            {
                return BadRequest("Icon data is required");
            }

            if (string.IsNullOrWhiteSpace(icon.Image))
            {
                return BadRequest("Icon image is required");
            }

            icon.Id = 0; // ensure DB generates ID
            var created = await _configurationService.CreateIcon(icon);
            return CreatedAtAction(nameof(GetById), new { id = created.Id }, created);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error creating icon");
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Update existing icon
    /// </summary>
    /// <param name="id">Icon ID</param>
    /// <param name="icon">Updated icon</param>
    /// <returns>Updated icon</returns>
    [HttpPut("{id}")]
    public async Task<ActionResult<Icons>> Update(int id, [FromBody] Icons icon)
    {
        try
        {
            if (icon == null)
            {
                return BadRequest("Icon data is required");
            }

            if (string.IsNullOrWhiteSpace(icon.Image))
            {
                return BadRequest("Icon image is required");
            }

            if (id != icon.Id)
            {
                return BadRequest("ID mismatch between URL and request body");
            }

            var updated = await _configurationService.UpdateIcon(id, icon);
            if (updated == null)
            {
                return NotFound($"Icon with ID {id} not found");
            }
            return Ok(updated);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error updating icon with ID {IconId}", id);
            return StatusCode(500, "Internal server error");
        }
    }

    /// <summary>
    /// Delete icon
    /// </summary>
    /// <param name="id">Icon ID</param>
    /// <returns>Success status</returns>
    [HttpDelete("{id}")]
    public async Task<ActionResult> Delete(int id)
    {
        try
        {
            var deleted = await _configurationService.DeleteIcon(id);
            if (!deleted)
            {
                return NotFound($"Icon with ID {id} not found");
            }
            return NoContent();
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Error deleting icon with ID {IconId}", id);
            return StatusCode(500, "Internal server error");
        }
    }
}
