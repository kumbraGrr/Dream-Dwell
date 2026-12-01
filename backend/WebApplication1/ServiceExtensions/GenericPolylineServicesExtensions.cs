using Business.Services.GenericServices;
using Core.Infrastructure.Data.Models;
using Core.Services.DataServices;

namespace DreamDwell.ServiceExtensions
{
    public static class GenericPolylineServicesExtensions
    {
        public static void AddGenericPolylineServices(this IServiceCollection services)
        {
            // Administrative
            services.AddTransient<IGenericPolylineService<Road>, GenericPolylineService<Road>>();
        }
    }
}
