#!/usr/bin/env bash
# Download the Greater London OSM extract and start self-hosted Valhalla on :8002.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/valhalla data/osm
URL="https://download.geofabrik.de/europe/united-kingdom/england/greater-london-latest.osm.pbf"
PBF="data/osm/greater-london-latest.osm.pbf"
if [ ! -f "$PBF" ]; then
  echo "Downloading Greater London extract (~131 MB)..."
  curl -L --fail -o "$PBF" "$URL"
fi
cp -n "$PBF" data/valhalla/ || true
if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is not installed. Install Docker (or run Valhalla natively) and re-run this script." >&2
  echo "The backend works without Valhalla using flagged 'estimated' fallbacks." >&2
  exit 1
fi
docker compose up -d valhalla
echo "Waiting for Valhalla (tile build can take several minutes on first run)..."
for i in $(seq 1 120); do
  if curl -sf http://localhost:8002/status >/dev/null; then echo "Valhalla is ready on http://localhost:8002"; exit 0; fi
  sleep 5
done
echo "Valhalla did not become ready; check: docker logs meetup-valhalla" >&2
exit 1
