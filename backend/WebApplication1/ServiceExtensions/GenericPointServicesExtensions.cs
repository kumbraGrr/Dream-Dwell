using Business.Services.GenericServices;
using Core.Infrastructure.Data.Models;
using Core.Services.DataServices;

namespace DreamDwell.ServiceExtensions;

public static class GenericPointServicesExtensions
{
    public static void AddGenericPointServices(this IServiceCollection services)
    {
        // Administrative
        services.AddTransient<IGenericPolygonDataService<AdministrativeBorder>, GenericPolygonDataService<AdministrativeBorder>>();
    }
}
