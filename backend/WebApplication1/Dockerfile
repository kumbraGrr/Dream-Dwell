FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY WebApplication1/DreamDwell.csproj WebApplication1/
COPY WebApplication1/Business/Business.csproj WebApplication1/Business/
COPY WebApplication1/Core/Core.csproj WebApplication1/Core/
COPY WebApplication1/Infrastructure/Infrastructure.csproj WebApplication1/Infrastructure/
RUN dotnet restore WebApplication1/DreamDwell.csproj
COPY . .
WORKDIR /src/WebApplication1
RUN dotnet publish DreamDwell.csproj -c Release -o /app/publish /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
EXPOSE 5212
ENV ASPNETCORE_URLS=http://+:5212
COPY --from=build /app/publish .
ENTRYPOINT ["dotnet", "DreamDwell.dll"]