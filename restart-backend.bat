@echo off
echo Stopping and restarting DreamDwell Backend Server...
echo.

cd backend\WebApplication1

echo Building the project...
dotnet build

if %ERRORLEVEL% neq 0 (
    echo Build failed! Please check for errors.
    pause
    exit /b 1
)

echo.
echo Starting the server...
echo You can access the API at: http://localhost:5212 (HTTP) or https://localhost:7008 (HTTPS)
echo.
echo Press Ctrl+C to stop the server
echo.

dotnet run

pause
