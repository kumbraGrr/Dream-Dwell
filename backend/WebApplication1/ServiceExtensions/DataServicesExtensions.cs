using Business.Services.DataServices;
using Core.Services.Services;

namespace DreamDwell.ServiceExtensions;

public static class DataServicesExtensions
{
    public static void AddDataServices(this IServiceCollection services)
    {
        // Administrative services
        services.AddTransient<IAdministrativeBorderService, AdministrativeBorderService>();
    }
}
