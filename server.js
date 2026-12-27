'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const G = require('./game');

const PORT = process.env.PORT || 3000;

// Finds public/index.html even if the folder or file name has stray spaces or different capitals
// (for example a folder accidentally named "public " with a trailing space).
function findPublicDir() {
  try {
    const hit = fs.readdirSync(__dirname, { withFileTypes: true })
      .find((d) => d.isDirectory() && d.name.trim().toLowerCase() === 'public');
    if (hit) return path.join(__dirname, hit.name);
  } catch (e) { /* fall through */ }
  return path.join(__dirname, 'public');
}
function findIndex() {
  const dir = findPublicDir();
  try {
    const hit = fs.readdirSync(dir).find((f) => f.trim().toLowerCase() === 'index.html');
    if (hit) return path.join(dir, hit);
  } catch (e) { /* fall through */ }
  return path.join(dir, 'index.html');
}
const MAX_PLAYERS = 3;
const COLORS = ['#FF7A1A', '#27B7E8', '#E8509B'];
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const rooms = new Map();

// ---------- HTTP: every path serves the game page (so /?room=ABCD works) ----------
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }
  const INDEX = findIndex();
  fs.readFile(INDEX, (err, data) => {
    if (err) {
      const list = (dir) => { try { return fs.readdirSync(dir).join(', ') || '(empty)'; } catch (e) { return '(missing: ' + e.code + ')'; } };
      const report = [
        'Could not load the game page.',
        'Error: ' + err.code,
        'Looked for: ' + INDEX,
        'Files next to server.js: ' + list(__dirname),
        'Files inside public: ' + list(findPublicDir()),
      ].join('\n');
      console.error(report);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(report);
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 4096 });

// ---------- helpers ----------
function send(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(room, obj) {
  const msg = JSON.stringify(obj);
  for (const p of room.players) {
    if (p.ws && p.ws.readyState === 1) p.ws.send(msg);
  }
}
function cleanName(raw) {
  const n = String(raw || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 14);
  return n || 'Player';
}
function makeCode() {
  for (let tries = 0; tries < 200; tries++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
    if (!rooms.has(c)) return c;
  }
  return null;
}
const r1 = (n) => Math.round(n * 10) / 10;
const r3 = (n) => Math.round(n * 1000) / 1000;

function roomInfo(room) {
  return {
    t: 'room',
    code: room.code,
    phase: room.phase,
    host: room.host,
    players: room.players.map((p) => ({ id: p.id, name: p.name, color: p.color, connected: p.connected })),
    results: room.results,
  };
}
function broadcastRoom(room) {
  broadcast(room, roomInfo(room));
}

function addPlayer(room, name) {
  const used = new Set(room.players.map((p) => p.id));
  let id = 0;
  while (used.has(id)) id++;
  const player = {
    id,
    name,
    color: COLORS[id],
    token: crypto.randomBytes(12).toString('hex'),
    ws: null,
    connected: false,
    disconnectedAt: 0,
    input: { s: 0, g: 0, b: 0 },
    inputAt: 0,
    car: null,
  };
  room.players.push(player);
  if (room.host === null) room.host = id;
  return player;
}

function attach(ws, room, player) {
  if (player.ws && player.ws !== ws) {
    player.ws.ctx = null;
    try { player.ws.close(); } catch (e) { /* ignore */ }
  }
  ws.ctx = { room, player };
  player.ws = ws;
  player.connected = true;
  player.input = { s: 0, g: 0, b: 0 };
  player.inputAt = Date.now();
  room.lastActive = Date.now();
  send(ws, {
    t: 'joined',
    room: room.code,
    token: player.token,
    you: player.id,
    laps: G.LAPS,
  });
  broadcastRoom(room);
}

function pickHost(room) {
  const next = room.players.find((p) => p.connected) || room.players[0];
  room.host = next ? next.id : null;
}

function removePlayer(room, player) {
  room.players = room.players.filter((p) => p !== player);
  if (room.players.length === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.host === player.id) pickHost(room);
  broadcastRoom(room);
}

// Race order: finishers by time, then everyone else by distance covered.
function standings(room) {
  return [...room.players].sort((a, b) => {
    const fa = a.car.finTime, fb = b.car.finTime;
    if (fa != null && fb != null) return fa - fb;
    if (fa != null) return -1;
    if (fb != null) return 1;
    return b.car.prog - a.car.prog;
  });
}

function startCountdown(room) {
  room.players = room.players.filter((p) => p.connected);
  room.players.forEach((p, i) => {
    p.car = G.newCar(i);
    p.input = { s: 0, g: 0, b: 0 };
  });
  room.results = [];
  room.firstFinishAt = 0;
  room.phase = 'countdown';
  room.goAt = Date.now() + 3000;
  room.raceStart = room.goAt;
  broadcastRoom(room);
}

function finishRace(room, now) {
  room.phase = 'done';
  room.endAt = now;
  room.results = standings(room).map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    time: p.car.finTime != null ? r3(p.car.finTime) : null,
  }));
  broadcastRoom(room);
}

function simulate(room, now, dt) {
  const racing = room.phase === 'racing';
  for (const p of room.players) {
    const c = p.car;
    const stale = now - p.inputAt > 1000;
    const drive = racing && c.finTime == null && p.connected && !stale;
    G.stepCar(c, drive ? p.input : G.NO_INPUT, dt);
  }
  G.collide(room.players.map((p) => p.car));
  for (const p of room.players) {
    const c = p.car;
    G.updateProgress(c);
    if (racing && c.finTime == null && c.prog >= G.LAPS * G.S) {
      c.finTime = (now - room.raceStart) / 1000;
      if (!room.firstFinishAt) room.firstFinishAt = now;
    }
  }
  if (racing) {
    const active = room.players.filter((p) => p.connected);
    const allDone = active.length > 0 && active.every((p) => p.car.finTime != null);
    const graceOver = room.firstFinishAt && now - room.firstFinishAt > 20000;
    const tooLong = now - room.raceStart > 5 * 60 * 1000;
    if (allDone || graceOver || tooLong || active.length === 0) finishRace(room, now);
  }
}

function sendSnapshot(room, now) {
  const order = standings(room);
  const rank = new Map(order.map((p, i) => [p.id, i + 1]));
  const msg = {
    t: 's',
    ph: room.phase,
    cd: room.phase === 'countdown' ? Math.max(0, room.goAt - now) : 0,
    rt: room.phase === 'countdown' ? 0 : r1(((room.phase === 'racing' ? now : room.endAt) - room.raceStart) / 1000),
    cars: room.players.map((p) => ({
      i: p.id,
      x: r1(p.car.x),
      y: r1(p.car.y),
      a: r3(p.car.a),
      v: Math.round(p.car.v),
      p: r3(p.car.prog / G.S),
      r: rank.get(p.id),
      f: p.car.finTime != null ? 1 : 0,
    })),
  };
  broadcast(room, msg);
}

// ---------- WebSocket handling ----------
wss.on('connection', (ws) => {
  ws.ctx = null;
  send(ws, { t: 'track', track: G.TRACK_PUBLIC, laps: G.LAPS });

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    const now = Date.now();
    const ctx = ws.ctx;
    if (ctx) ctx.room.lastActive = now;

    switch (m.t) {
      case 'ping':
        return send(ws, { t: 'pong' });

      case 'create': {
        if (ctx) return;
        const code = makeCode();
        if (!code) return send(ws, { t: 'err', msg: 'The server is busy. Try again in a moment.' });
        const room = {
          code, players: [], host: null, phase: 'lobby', results: [],
          goAt: 0, raceStart: 0, endAt: 0, firstFinishAt: 0, lastActive: now,
        };
        rooms.set(code, room);
        return attach(ws, room, addPlayer(room, cleanName(m.name)));
      }

      case 'join': {
        if (ctx) return;
        const room = rooms.get(String(m.room || '').toUpperCase());
        if (!room) return send(ws, { t: 'err', msg: 'Room not found. Check the code and try again.' });
        if (room.phase !== 'lobby') return send(ws, { t: 'err', msg: 'That race has already started. Ask for a new room.' });
        if (room.players.length >= MAX_PLAYERS) return send(ws, { t: 'err', msg: 'That room is full (3 players).' });
        return attach(ws, room, addPlayer(room, cleanName(m.name)));
      }

      case 'rejoin': {
        if (ctx) return;
        const room = rooms.get(String(m.room || '').toUpperCase());
        const player = room && room.players.find((p) => p.token === m.token);
        if (!player) return send(ws, { t: 'err', fatal: true, msg: 'That room has ended. Create or join a new one.' });
        return attach(ws, room, player);
      }

      case 'in': {
        if (!ctx) return;
        const p = ctx.player;
        p.input = {
          s: Math.max(-1, Math.min(1, Number(m.s) || 0)),
          g: m.g ? 1 : 0,
          b: m.b ? 1 : 0,
        };
        p.inputAt = now;
        return;
      }

      case 'start': {
        if (!ctx || ctx.room.phase !== 'lobby' || ctx.room.host !== ctx.player.id) return;
        return startCountdown(ctx.room);
      }

      case 'again': {
        if (!ctx || ctx.room.phase !== 'done' || ctx.room.host !== ctx.player.id) return;
        ctx.room.phase = 'lobby';
        ctx.room.results = [];
        return broadcastRoom(ctx.room);
      }

      case 'leave': {
        if (!ctx) return;
        const { room, player } = ctx;
        ws.ctx = null;
        player.ws = null;
        player.connected = false;
        player.disconnectedAt = now;
        if (room.phase === 'lobby' || room.phase === 'done') removePlayer(room, player);
        else {
          if (room.host === player.id) pickHost(room);
          broadcastRoom(room);
        }
        return;
      }
    }
  });

  ws.on('close', () => {
    const ctx = ws.ctx;
    if (!ctx || ctx.player.ws !== ws) return;
    const { room, player } = ctx;
    player.connected = false;
    player.disconnectedAt = Date.now();
    player.input = { s: 0, g: 0, b: 0 };
    room.lastActive = Date.now();
    if (room.host === player.id) pickHost(room);
    broadcastRoom(room);
  });

  ws.on('error', () => { /* handled by close */ });
});

// ---------- main loop: 60 Hz physics, 30 Hz snapshots ----------
let last = Date.now();
let tick = 0;
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  tick++;
  for (const room of rooms.values()) {
    if (room.phase === 'countdown' && now >= room.goAt) {
      room.phase = 'racing';
      broadcastRoom(room);
    }
    if (room.phase === 'countdown' || room.phase === 'racing' || room.phase === 'done') {
      simulate(room, now, dt);
      const moving = room.phase !== 'done' || room.players.some((p) => Math.abs(p.car.v) > 0.5);
      if (moving && tick % 2 === 0) sendSnapshot(room, now);
    }
  }
}, 1000 / 60);

// ---------- housekeeping ----------
setInterval(() => {
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    if (room.phase === 'lobby' || room.phase === 'done') {
      for (const p of [...room.players]) {
        if (!p.connected && now - p.disconnectedAt > 60000) removePlayer(room, p);
      }
    }
    if (rooms.has(room.code) && room.players.every((p) => !p.connected) && now - room.lastActive > 5 * 60000) {
      rooms.delete(room.code);
    }
  }
}, 10000);

server.listen(PORT, () => console.log('Ovalrush running on port ' + PORT));
