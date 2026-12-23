#!/bin/sh
mkdir -p /app/db
if [ ! -f /app/db/custom.db ] && [ -f /app/db-template/custom.db ]; then
  echo "=== init empty persistent disk from template DB ==="
  cp /app/db-template/custom.db /app/db/custom.db
fi

echo "=== seed staff & 40 tables ==="
node seed.js 2>&1 || echo "seed warning"

export PORT=${PORT:-3000}
export HOSTNAME=0.0.0.0
export NODE_PATH=/app/node_modules

if [ -f .next/standalone/custom-server.js ]; then
  echo "=== start unified Next.js standalone + Socket.io (PORT=$PORT) ==="
  cd .next/standalone && exec node custom-server.js
else
  echo "=== fallback: realtime + next start (PORT=$PORT) ==="
  cd mini-services/realtime-sync && bun index.ts &
  sleep 2
  exec npx next start -H 0.0.0.0 -p ${PORT:-3000}
fi
