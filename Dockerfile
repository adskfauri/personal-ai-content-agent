FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

COPY SocialAI.Cloud/SocialAI.Cloud.csproj SocialAI.Cloud/
RUN dotnet restore SocialAI.Cloud/SocialAI.Cloud.csproj

COPY SocialAI.Cloud/ SocialAI.Cloud/
RUN dotnet publish SocialAI.Cloud/SocialAI.Cloud.csproj \
    --configuration Release \
    --no-restore \
    --output /app/publish \
    /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
ENV ASPNETCORE_URLS=http://+:8080 \
    DOTNET_EnableDiagnostics=0
EXPOSE 8080
COPY --from=build /app/publish .
USER $APP_UID
ENTRYPOINT ["dotnet", "SocialAI.Cloud.dll"]
