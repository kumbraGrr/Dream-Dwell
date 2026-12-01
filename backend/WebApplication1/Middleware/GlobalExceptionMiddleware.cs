using System.Net;
using System.Text.Json;

namespace DreamDwell.Middleware;

/// <summary>
/// Catches any unhandled exception thrown downstream, logs it with full context
/// (keeps stack trace on server only), and returns a ProblemDetails-style body
/// with a correlation id. Clients never see raw stack traces.
/// </summary>
public sealed class GlobalExceptionMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<GlobalExceptionMiddleware> _logger;
    private readonly IHostEnvironment _env;

    public GlobalExceptionMiddleware(
        RequestDelegate next,
        ILogger<GlobalExceptionMiddleware> logger,
        IHostEnvironment env)
    {
        _next = next;
        _logger = logger;
        _env = env;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await _next(context);
        }
        catch (Exception ex)
        {
            await HandleAsync(context, ex);
        }
    }

    private async Task HandleAsync(HttpContext context, Exception ex)
    {
        // Use the existing request TraceIdentifier so this id shows up in
        // AspNetCore request logs too — one id links client-facing errors to
        // the Serilog entry.
        var traceId = context.TraceIdentifier;

        _logger.LogError(
            ex,
            "Unhandled exception processing {Method} {Path} (trace {TraceId})",
            context.Request.Method,
            context.Request.Path,
            traceId);

        if (context.Response.HasStarted)
        {
            // Too late to rewrite — response already flushed. Just let the
            // pipeline die so Kestrel drops the connection.
            return;
        }

        context.Response.Clear();
        context.Response.StatusCode = (int)HttpStatusCode.InternalServerError;
        context.Response.ContentType = "application/problem+json";

        var payload = new
        {
            type = "https://httpstatuses.io/500",
            title = "Internal Server Error",
            status = 500,
            // Only surface the exception message outside Production so devs can debug.
            detail = _env.IsProduction()
                ? "An unexpected error occurred. Reference the traceId when reporting."
                : ex.Message,
            traceId,
        };

        await context.Response.WriteAsync(
            JsonSerializer.Serialize(payload, new JsonSerializerOptions
            {
                PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            }));
    }
}
