#!/bin/bash

echo "Stopping and restarting DreamDwell Backend Server..."
echo

cd backend/WebApplication1

echo "Building the project..."
dotnet build

if [ $? -ne 0 ]; then
    echo "Build failed! Please check for errors."
    exit 1
fi

echo
echo "Starting the server..."
echo "You can access the API at: http://localhost:5212 (HTTP) or https://localhost:7008 (HTTPS)"
echo
echo "Press Ctrl+C to stop the server"
echo

dotnet run
