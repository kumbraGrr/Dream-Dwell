using AutoMapper;
using Core.Geo;
using Core.Infrastructure.External.Geocoding;
using Core.Infrastructure.External.Geocoding.Nominatim;
using Core.Infrastructure.External.Routing.Valhalla;
using Infrastructure.External.Geocoding.Models;

namespace DreamDwell.Mapper;

public class AutoMapper : Profile
{
    public AutoMapper()
    {
        CreateMap<GeoCodingResponse, CoordinateModel>()
            .ForMember(dest => dest.Lat, opt => opt.MapFrom(src => src.Latitude))
            .ForMember(dest => dest.Lon, opt => opt.MapFrom(src => src.Longitude));

        CreateMap<GeoCodingResponse, GeocodingLocationModel>()
            .ForPath(dest => dest.Address.HouseNumber, opt => opt.MapFrom(src => src.Address.HouseNumber))
            .ForPath(dest => dest.Address.StreetName, opt => opt.MapFrom(src => src.Address.Road))
            .ForPath(dest => dest.Address.PostalCode, opt => opt.MapFrom(src => src.Address.Postcode))
            .ForPath(dest => dest.Address.City, opt => opt.MapFrom(src => src.Address.GetCity()))
            .ForPath(dest => dest.Address.Country, opt => opt.MapFrom(src => src.Address.Country))
            .ForPath(dest => dest.Coordinates.Lat, opt => opt.MapFrom(src => src.Latitude))
            .ForPath(dest => dest.Coordinates.Lon, opt => opt.MapFrom(src => src.Longitude));
    }
}
