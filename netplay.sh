#!/usr/bin/env bash
# Ouvre le netplay : serveur de signalisation (netplay-server/) + tunnel HTTPS ngrok.
# Ctrl+C (ou fermer le terminal) arrête tout => netplay fermé (le bouton disparaît du site).
#
#   ./netplay.sh            serveur + tunnel ngrok (accessible depuis Internet)
#   ./netplay.sh --local    serveur seulement (http://localhost:3001, pour dev.sh)
#
# Variables optionnelles :
#   PORT=3001
#   ORIGINS="https://ton-site,http://localhost:8000"   origines autorisées (défaut: *)
#   NGROK_DOMAIN=autre.ngrok-free.dev                   domaine ngrok (défaut: celui de BonjourArcade)
set -euo pipefail

cd "$(dirname "$0")/netplay-server"
PORT="${PORT:-3001}"
NGROK_DOMAIN="${NGROK_DOMAIN:-snowstorm-unshaven-underhand.ngrok-free.dev}"
export PORT
PIDS=()

cleanup() {
  trap - EXIT INT TERM
  echo; echo "Fermeture du netplay..."
  for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null || true; done
  wait 2>/dev/null || true
  echo "Netplay fermé."
}
trap cleanup EXIT INT TERM

if lsof -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Le port $PORT est déjà utilisé (netplay déjà ouvert ?)." >&2; exit 1
fi

[ -d node_modules ] || npm install --silent

node server.js & PIDS+=($!)
sleep 1
kill -0 "${PIDS[0]}" 2>/dev/null || { echo "Le serveur n'a pas démarré." >&2; exit 1; }

if [ "${1:-}" = "--local" ]; then
  echo "Netplay ouvert en local : http://localhost:$PORT  (Ctrl+C pour fermer)"
  wait "${PIDS[0]}"; exit 0
fi

command -v ngrok >/dev/null || { echo "ngrok introuvable (brew install ngrok)." >&2; exit 1; }

if [ -n "${NGROK_DOMAIN:-}" ]; then
  ngrok http "$PORT" --url "$NGROK_DOMAIN" --log=stdout >/dev/null & PIDS+=($!)
else
  ngrok http "$PORT" --log=stdout >/dev/null & PIDS+=($!)
fi

URL=""
for _ in $(seq 1 20); do
  URL=$(curl -s localhost:4040/api/tunnels 2>/dev/null | python3 -c 'import sys,json
try: print(next(t["public_url"] for t in json.load(sys.stdin)["tunnels"] if t["public_url"].startswith("https")))
except Exception: pass' || true)
  [ -n "$URL" ] && break
  sleep 1
done
[ -n "$URL" ] || { echo "Impossible d'obtenir l'URL ngrok (ngrok authtoken configuré ?)." >&2; exit 1; }

echo
echo "Netplay OUVERT : $URL"
echo "Lien à partager (ajoute &netplay=... à une URL /play/) :"
echo "  <url-du-jeu>?netplay=$URL"
echo "Ctrl+C pour fermer."
wait "${PIDS[0]}"
