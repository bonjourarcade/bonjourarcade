# Netplay: état du chantier (2026-12-12)

## Architecture actuelle
- Serveur de signalisation: `netplay-server/server.js` (Socket.IO), lancé par `./netplay.sh` (+ tunnel ngrok à domaine fixe). Si le serveur est éteint, le bouton netplay disparaît du site.
- Modèle **streaming**: l'host fait tourner le jeu, les guests reçoivent sa vidéo (WebRTC, `canvas.captureStream`) et lui renvoient leurs inputs par un data channel. Le client est `public/4.3.0-pre-data/src/netplay.js` (EmulatorJS vendoré, chargé non minifié grâce à `EJS_DEBUG_XX: true`).
- ICE: STUN public + **TURN Cloudflare** dont les identifiants temporaires (1 h) sont servis par `GET /ice` du serveur. La clé vit dans `netplay-server/.env` (`CF_TURN_KEY_ID`, `CF_TURN_API_TOKEN`; gabarit `.env.example`, ignoré par git, chmod 600). Révocable dans Cloudflare > Realtime > TURN Server. L'ancien TURN `openrelay.metered.ca` est mort (DNS vers 192.0.2.1).
- Config côté page: `public/play/index.html` (`?netplay=<url>` mémorisé, `?netplay=off` l'efface, `?netplayaudio=1` réactive l'audio).

## Ce qui marche
Room entre deux appareils (téléphone host, laptop guest): vidéo + inputs OK, via relais Cloudflare (chemin `relay -> prflx`, RTT ~43 ms).

## Patchs locaux dans le EmulatorJS vendoré (à réappliquer si EJS est mis à jour)
1. `src/netplay.js`, espion `AudioNode.connect` (`_ejsAudioTaps`, marqué « BonjourArcade patch »): capture l'audio des cores qui ne passent pas par OpenAL. Genesis Plus GX: `Module.AL.currentCtx` est vide.
2. `src/netplay.js`: audio du netplay **désactivé par défaut** (`window.EJS_netplayAudio`), parce que le flux audio rendait le jeu saccadé et injouable. Le guest n'a donc pas de son. Réactiver avec `?netplayaudio=1` pour retester.
3. (ancien) `src/emulator.js`: patch `.m3u` PSX.

## Problèmes ouverts / pistes
- **Fluidité de la vidéo** (saccades, décalage): cause non confirmée. À mesurer sur l'**host** avec `outbound-rtp` (`qualityLimitationReason`: bandwidth ou cpu, `framesPerSecond`).
- **Plafond de débit** (`adjustVideoBitrate`, ~l.1347 de `netplay.js`): 900 kbit/s « en relais » contre 2,5 Mbit/s en direct. Défaut: `usingRelay` devient vrai dès qu'un candidat relais est *obtenu* (l.~1143), pas quand le chemin *utilisé* est un relais. Depuis que Cloudflare est configuré, le plafond est donc **toujours à 900 kbit/s**. Correctif prévu: décider selon le candidat nominé (`getStats()` > `candidate-pair`) et relever le plafond relais à ~2,5 Mbit/s. Pas encore appliqué.
- La capture est plafonnée à 30 fps pour un jeu à 60.
- Le chemin direct local (`host -> host`) n'aboutit pas, même sur le même Wi-Fi (mDNS `.local` ou isolation des clients?). Non diagnostiqué.
- Idée long terme: **rollback netcode** (inputs seulement, le jeu tourne des deux côtés). Réaliste pour 8/16 bits (Genesis, NES, SNES, GBA), mais bloqué par l'API d'EJS: pas de « avance d'une image », savestates via le système de fichiers virtuel (`GameManager.getState/loadState`). Il faudrait recompiler les cores. Premier pas: tester le déterminisme et mesurer le coût d'un savestate sur Genesis.

## Diagnostics utiles (console du navigateur)
- Host, envoi vidéo: `Object.values(EJS_emulator.netplay.peerConnections).forEach(e => e.pc.getStats().then(s => s.forEach(r => r.type==='outbound-rtp' && r.kind==='video' && console.log(r.framesPerSecond, r.qualityLimitationReason, r.targetBitrate))))`
- Guest, réception: même chose avec `inbound-rtp` (`framesDecoded`, `framesDropped`, `packetsLost`, `jitterBufferDelay`).
- Chemin ICE: `candidate-pair` nominé + `candidateType` local/distant (`host`/`srflx`/`prflx` = direct, `relay` = via Cloudflare).
- Source du son: `EJS_emulator.Module.AL.currentCtx`, `EJS_emulator.netplay.localStream.getAudioTracks().length`.

## Déploiement (piège)
bonjourarcade.com est servi par **GitHub Pages** (workflow `.github/workflows/static.yml`), pas par GitLab. Un push met `origin` (GitLab) et `github` à jour. Si l'étape « Deploy to GitHub Pages » échoue (« 0 artifact » ou « Multiple artifacts »), **ne pas utiliser « Re-run jobs »**: lancer un nouveau run avec **Run workflow** sur `main`.
