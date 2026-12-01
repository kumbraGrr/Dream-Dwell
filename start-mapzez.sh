#!/usr/bin/env bash
set -euo pipefail

docker network create mapzez-net >/dev/null 2>&1 || true

mkdir -p data/valhalla data/nominatim data/otp

docker compose -f docker-compose.mapzez.yml up -d

echo "Stack started. Nginx: http://localhost (or your domain)"