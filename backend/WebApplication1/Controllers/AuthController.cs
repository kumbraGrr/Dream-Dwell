using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;

namespace DreamDwell.Controllers;

[Route("api/[controller]")]
[ApiController]
public class AuthController : ControllerBase
{
    private readonly ILogger<AuthController> _logger;

    public AuthController(ILogger<AuthController> logger)
    {
        _logger = logger;
    }

    [HttpGet("user")]
    [Authorize]
    public IActionResult GetUser()
    {
        try
        {
            var user = new UserInfo
            {
                Id = User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? "unknown",
                Email = User.FindFirst(ClaimTypes.Email)?.Value ?? User.FindFirst("email")?.Value ?? "unknown",
                Name = User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst("preferred_username")?.Value ?? "unknown",
                Role = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("realm_access")?.Value ?? "user"
            };

            return Ok(new { Success = true, User = user });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error getting user info");
            return StatusCode(500, new { Success = false, Error = "An error occurred while getting user info" });
        }
    }

    [HttpPost("validate")]
    [Authorize]
    public IActionResult ValidateToken()
    {
        return Ok(new { Success = true, Message = "Token is valid" });
    }
}

public class LoginRequest
{
    public string Email { get; set; } = null!;
    public string Password { get; set; } = null!;
}

public class LoginResponse
{
    public bool Success { get; set; }
    public UserInfo? User { get; set; }
    public string? Token { get; set; }
    public string? Error { get; set; }
}

public class UserInfo
{
    public string Id { get; set; } = null!;
    public string Email { get; set; } = null!;
    public string Name { get; set; } = null!;
    public string Role { get; set; } = null!;
}
