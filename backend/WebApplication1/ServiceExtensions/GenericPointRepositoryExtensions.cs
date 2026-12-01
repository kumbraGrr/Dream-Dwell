using Core.Infrastructure.Data.Models;
using Core.Infrastructure.Repositories.Generic;
using Infrastructure.Data.Repositories;

namespace DreamDwell.ServiceExtensions;

public static class GenericPointRepositoryExtensions
{
    public static void AddGenericPointRepositories(this IServiceCollection services)
    {
        // Administrative
        services.AddScoped<IGenericPolygonDataRepository<AdministrativeBorder>, GenericPolygonDataRepository<AdministrativeBorder>>();
    }
}
