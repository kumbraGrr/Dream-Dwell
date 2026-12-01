$ErrorActionPreference = "Stop"

try {
  docker network create mapzez-net | Out-Null
} catch {}

New-Item -ItemType Directory -Force data\valhalla | Out-Null
New-Item -ItemType Directory -Force data\nominatim | Out-Null
New-Item -ItemType Directory -Force data\otp | Out-Null

docker compose -f docker-compose.mapzez.yml up -d

Write-Host "Stack started. Nginx: http://localhost (or your domain)"