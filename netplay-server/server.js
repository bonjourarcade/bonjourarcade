// Serveur de signalisation netplay pour le client EmulatorJS (src/netplay.js).
// Il ne transporte que la signalisation (rooms, chat, WebRTC offer/answer/ICE).
// La vidéo/audio/inputs passent en WebRTC directement entre les navigateurs.
const http = require("http");
const fs = require("fs");
const path = require("path");

// Charge netplay-server/.env (KEY=VALUE) sans dépendance. Les variables déjà définies gagnent.
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
} catch (e) { /* pas de .env : TURN désactivé */ }

const CF_TURN_KEY_ID = process.env.CF_TURN_KEY_ID;
const CF_TURN_API_TOKEN = process.env.CF_TURN_API_TOKEN;
const ICE_TTL = 3600; // durée de vie des identifiants TURN (secondes)
const { Server } = require("socket.io");

const PORT = parseInt(process.env.PORT || "3001", 10);
// Origines autorisées (CORS). Ex: ORIGINS="https://bonjourarcade.com,http://localhost:8000"
const ORIGINS = (process.env.ORIGINS || "*").split(",").map((s) => s.trim());
const cors = { origin: ORIGINS.includes("*") ? true : ORIGINS, methods: ["GET", "POST"] };

// rooms: sessionid -> { owner: socketId, extra, maxPlayers, password, users: { userid: {...extra, socketId} } }
const rooms = new Map();

const httpServer = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const origin = req.headers.origin;
  if (origin && (ORIGINS.includes("*") || ORIGINS.includes(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] || "*");
    res.setHeader("Access-Control-Max-Age", "600");
    res.writeHead(204);
    return res.end();
  }
  if (url.pathname === "/list") {
    const domain = url.searchParams.get("domain");
    const gameId = url.searchParams.get("game_id");
    const out = {};
    for (const [sid, r] of rooms) {
      if (r.extra.domain !== domain || String(r.extra.game_id) !== String(gameId)) continue;
      out[sid] = {
        room_name: r.extra.room_name,
        current: Object.keys(r.users).length,
        max: r.maxPlayers,
        hasPassword: !!r.password,
      };
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(out));
  }
  if (url.pathname === "/ice") {
    // Identifiants TURN temporaires Cloudflare : la clé reste ici, le navigateur ne reçoit que des identifiants qui expirent.
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    if (!CF_TURN_KEY_ID || !CF_TURN_API_TOKEN) { res.writeHead(200); return res.end("[]"); }
    fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${CF_TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${CF_TURN_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: ICE_TTL }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Cloudflare HTTP " + r.status))))
      .then((j) => { res.writeHead(200); res.end(JSON.stringify(j.iceServers || [])); })
      .catch((e) => { console.error("[netplay] /ice:", e.message); res.writeHead(200); res.end("[]"); });
    return;
  }
  if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }
  res.writeHead(404);
  res.end();
});

const io = new Server(httpServer, { cors, maxHttpBufferSize: 1e6 });

function leave(socket) {
  const sid = socket.data.roomId;
  if (!sid) return;
  const room = rooms.get(sid);
  socket.leave(sid);
  socket.data.roomId = null;
  if (!room) return;
  if (room.owner === socket.id) {
    // L'hôte part : on ferme la room et on déconnecte les invités de la room
    rooms.delete(sid);
    io.to(sid).emit("users-updated", {});
    io.in(sid).socketsLeave(sid);
    return;
  }
  delete room.users[socket.data.userid];
  io.to(sid).emit("users-updated", room.users);
}

io.on("connection", (socket) => {
  socket.on("open-room", (data, cb) => {
    try {
      const extra = data && data.extra;
      if (!extra || !extra.sessionid) return cb && cb("Invalid request");
      if (rooms.has(extra.sessionid)) return cb && cb("Room already exists");
      const maxPlayers = Math.max(2, Math.min(parseInt(data.maxPlayers, 10) || 2, 4));
      const room = {
        owner: socket.id,
        extra,
        maxPlayers,
        password: data.password || null,
        users: { [extra.userid]: { ...extra, socketId: socket.id } },
      };
      rooms.set(extra.sessionid, room);
      socket.join(extra.sessionid);
      socket.data.roomId = extra.sessionid;
      socket.data.userid = extra.userid;
      cb && cb(null);
      io.to(extra.sessionid).emit("users-updated", room.users);
    } catch (e) {
      cb && cb("Server error");
    }
  });

  socket.on("join-room", (data, cb) => {
    try {
      const extra = data && data.extra;
      const room = extra && rooms.get(extra.sessionid);
      if (!room) return cb && cb("Room not found");
      if (room.password && room.password !== data.password) return cb && cb("Incorrect password");
      if (Object.keys(room.users).length >= room.maxPlayers) return cb && cb("Room is full");
      room.users[extra.userid] = { ...extra, socketId: socket.id };
      socket.join(extra.sessionid);
      socket.data.roomId = extra.sessionid;
      socket.data.userid = extra.userid;
      cb && cb(null, room.users);
      io.to(extra.sessionid).emit("users-updated", room.users);
    } catch (e) {
      cb && cb("Server error");
    }
  });

  socket.on("leave-room", () => leave(socket));
  socket.on("disconnect", () => leave(socket));

  socket.on("data-message", (d) => {
    if (socket.data.roomId) socket.to(socket.data.roomId).emit("data-message", d);
  });

  socket.on("webrtc-signal", (data) => {
    if (!data || !data.target || !socket.data.roomId) return;
    // Ne relaie qu'entre membres de la même room
    const target = io.sockets.sockets.get(data.target);
    if (!target || target.data.roomId !== socket.data.roomId) return;
    const { target: _t, ...rest } = data;
    target.emit("webrtc-signal", { ...rest, sender: socket.id });
  });
});

httpServer.listen(PORT, () => console.log(`[netplay] écoute sur http://localhost:${PORT} (origines: ${ORIGINS.join(", ")})`));
