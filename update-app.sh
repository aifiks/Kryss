#!/bin/bash
# Oppdater Kryss-appen lokalt med Docker Compose

set -e

SCRIPT_DIR="$( cd -- "$( dirname -- "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"
cd "$SCRIPT_DIR"

echo "🔄 Oppdaterer Kryss..."

echo "📥 Hentar siste kode frå GitHub..."
git pull

echo "🏗️  Byggjer og startar container på nytt..."
docker compose up -d --build

echo "🧹 Ryddar gamle Docker-images..."
docker image prune -f

sleep 2
if docker ps | grep -q kryss-server; then
    echo "✅ Kryss oppdatert og køyrer! ($(date))"
    docker logs --tail 10 kryss-server
else
    echo "❌ Noko gjekk gale. Sjekk loggane:"
    docker logs kryss-server
    exit 1
fi
