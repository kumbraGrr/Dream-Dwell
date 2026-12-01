using Core.Infrastructure.Data.Models;
using Core.Infrastructure.Repositories.Generic;
using Infrastructure.Data.Repositories;

namespace DreamDwell.ServiceExtensions;

public static class GenericPolylineRepositoriesExtensions
{
    public static void AddGenericPolylineRepositories(this IServiceCollection services)
    {
        services.AddScoped<IGenericPolylineRepository<Road>, GenericPolylineRepository<Road>>();
    }
}
