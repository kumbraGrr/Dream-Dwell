using Core.Infrastructure.Data.Models;
using Core.Infrastructure.Repositories.Generic;
using Infrastructure.Data.Repositories;

namespace DreamDwell.ServiceExtensions;

public static class GenericPolygonDataService
{
    public static void AddGenericPolygonDataRepositories(this IServiceCollection services)
    {
        // Administrative
        services.AddScoped<IGenericPolygonDataRepository<AdministrativeBorder>, GenericPolygonDataRepository<AdministrativeBorder>>();
    }
}
