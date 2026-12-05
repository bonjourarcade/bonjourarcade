# Serveur netplay BonjourArcade

Serveur de signalisation Socket.IO pour le netplay d'EmulatorJS (rooms, chat, signaux WebRTC).
Le jeu lui-même passe en WebRTC directement entre navigateurs ; le serveur est très léger.

## Lancer en local
    cd netplay-server && npm install && npm start      # http://localhost:3001
    ./dev.sh                                            # site sur http://localhost:8000
Sur `localhost`, `/play` pointe automatiquement vers `http://localhost:3001`.

## Exposer le laptop au monde (site en HTTPS => le serveur doit être en HTTPS)
    ORIGINS="https://<ton-site>,http://localhost:8000" npm start
    ngrok http 3001          # ou: cloudflared tunnel --url http://localhost:3001
Puis donne l'URL https du tunnel à chaque joueur une fois : `https://<ton-site>/play/?...&netplay=https://xxxx.ngrok-free.app`
(mémorisé dans localStorage ; `&netplay=off` l'efface). Pour une URL permanente, mets
`"EJS_netplayServer": "https://..."` dans `public/config/emulator_settings.json`.

## Endpoints
- `GET /list?domain=&game_id=` : rooms ouvertes   - `GET /health`
- Socket.IO : `open-room`, `join-room`, `leave-room`, `data-message`, `webrtc-signal`, `users-updated`

## Patch EmulatorJS
`public/4.3.0-pre-data/src/emulator.js` (`checkSupportedOpts`) : le bouton netplay n'exige plus un
`gameId` numérique (le site utilise des IDs texte). À réappliquer lors d'une mise à jour d'EJS.
