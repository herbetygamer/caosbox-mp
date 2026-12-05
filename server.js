#!/usr/bin/env node
/**
 * CaosBox FPS — servidor relay multiplayer (ZERO dependências, só Node puro).
 *
 * - Na nuvem (Render/Railway/Fly): eles dão uma URL https:// pública; o jogo conecta em
 *   wss://<mesma-url>. Basta a variável PORT (a hospedagem define sozinha).
 * - Em casa / Wi-Fi: `node server.js` e no jogo use ws://IP_DO_PC:8080
 * - TLS próprio: TLS_CERT=./fullchain.pem TLS_KEY=./privkey.pem node server.js
 *
 * O servidor só repassa mensagens JSON pequenas entre os jogadores.
 */
'use strict';

const http = require('http');
const crypto = require('crypto');

const PORT = parseInt(process.env.PORT || '8080', 10);
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PLAYERS = parseInt(process.env.MAX_PLAYERS || '16', 10);
const MAX_FRAME = 64 * 1024;

const PALETTE = [
  0x4fc3f7, 0xff7043, 0x9ccc65, 0xba68c8, 0xffd54f,
  0x4db6ac, 0xf06292, 0x7986cb, 0xff8a65, 0x64ffda
];

const clients = new Map();
let nextId = 1;
const startedAt = Date.now();

function requestHandler(req, res) {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: true, players: clients.size, uptime: Math.round((Date.now() - startedAt) / 1000) }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end('CaosBox Multiplayer relay is running.\nJogadores online: ' + clients.size +
    '\nNo jogo, use este endereco trocando https:// por wss://');
}

let server;
if (process.env.TLS_CERT && process.env.TLS_KEY) {
  const fs = require('fs');
  const https = require('https');
  server = https.createServer({
    cert: fs.readFileSync(process.env.TLS_CERT),
    key: fs.readFileSync(process.env.TLS_KEY),
  }, requestHandler);
  console.log('TLS ativado (wss:// direto).');
} else {
  server = http.createServer(requestHandler);
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return; }
  if (clients.size >= MAX_PLAYERS) {
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    return;
  }

  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 15000);

  const id = nextId++;
  const color = PALETTE[(id - 1) % PALETTE.length];
  const client = { id, color, name: 'Player', ws: socket, buf: Buffer.alloc(0), last: null, alive: true, gone: false };
  clients.set(id, client);
  console.log('[+] jogador', id, 'conectou (' + clients.size + ' online)');

  const drop = () => {
    if (client.gone) return;
    client.gone = true;
    clients.delete(id);
    broadcast({ t: 'leave', id });
    console.log('[-] jogador', id, 'saiu (' + clients.size + ' online)');
  };
  socket.on('data', (d) => { client.alive = true; handleData(client, d); });
  socket.on('close', drop);
  socket.on('end', drop);
  socket.on('error', () => { try { socket.destroy(); } catch (_) {} drop(); });

  send(client, { t: 'welcome', id, color });
  const others = [];
  clients.forEach((c) => {
    if (c.id !== id && c.last) others.push(Object.assign({ id: c.id, color: c.color, name: c.name }, c.last));
  });
  if (others.length) send(client, { t: 'roster', players: others });
});

// ---- leitura de frames (RFC6455; frames do cliente vêm mascarados) ----
function handleData(client, d) {
  client.buf = client.buf.length ? Buffer.concat([client.buf, d]) : d;
  while (true) {
    const buf = client.buf;
    if (buf.length < 2) return;
    const b0 = buf[0], b1 = buf[1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;
    if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); offset = 4; }
    else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); offset = 10; }
    if (len > MAX_FRAME) { try { client.ws.destroy(); } catch (_) {} return; }
    let mask;
    if (masked) { if (buf.length < offset + 4) return; mask = buf.slice(offset, offset + 4); offset += 4; }
    if (buf.length < offset + len) return;
    let payload = buf.slice(offset, offset + len);
    if (masked) {
      const out = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
      payload = out;
    }
    client.buf = buf.slice(offset + len);

    if (opcode === 0x8) { try { sendFrame(client.ws, 0x8, Buffer.alloc(0)); client.ws.end(); } catch (_) {} return; }
    if (opcode === 0x9) { sendFrame(client.ws, 0xA, payload); continue; }   // ping -> pong
    if (opcode === 0xA) { continue; }                                       // pong
    if (opcode === 0x1) onMessage(client, payload.toString('utf8'));        // texto
  }
}

const STATE_KEYS = ['x', 'y', 'z', 'yaw', 'bodyYaw', 'pitch', 'vx', 'vy', 'vz', 'g', 'c', 'sp', 'sl', 'kt', 'pt', 'ps', 'ht', 'ta', 'gr', 'gd'];
function num(v) { v = +v; return Number.isFinite(v) ? v : 0; }

function onMessage(client, text) {
  let m; try { m = JSON.parse(text); } catch (e) { return; }
  if (!m || typeof m.t !== 'string') return;

  if (m.t === 'join') {
    client.name = String(m.name || 'Player').replace(/[\u0000-\u001f]/g, '').slice(0, 16) || 'Player';
    if (client.last) client.last.name = client.name;
    broadcast({ t: 'state', id: client.id, name: client.name, color: client.color, x: 0, y: 0, z: 14.5, bodyYaw: 0 }, client.id);
  } else if (m.t === 'state') {
    // posição + dados de animação (andar, agachar, chute, soco, marreta, ferramenta, segurar…)
    const st = { name: client.name };
    for (const k of STATE_KEYS) if (m[k] !== undefined) st[k] = num(m[k]);
    st.tool = m.tool | 0;
    client.last = st;
    broadcast(Object.assign({ t: 'state', id: client.id, color: client.color }, st), client.id);
  } else {
    // Repasse genérico (hit, died, prop*, bomb*, explode…) — o servidor carimba quem enviou.
    m.from = client.id;
    if (m.t === 'hit' || m.t === 'explode' || m.t.indexOf('prop') === 0 || m.t.indexOf('bomb') === 0) {
      if (m.t !== 'hit') m.owner = client.id;
    }
    if (m.t === 'died') m.victim = client.id;
    broadcast(m, client.id);
  }
}

function broadcast(msg, exceptId) {
  const data = Buffer.from(JSON.stringify(msg), 'utf8');
  clients.forEach((c) => { if (c.id !== exceptId) sendFrame(c.ws, 0x1, data); });
}
function send(client, msg) {
  sendFrame(client.ws, 0x1, Buffer.from(JSON.stringify(msg), 'utf8'));
}
function sendFrame(socket, opcode, payload) {
  if (!socket || socket.destroyed) return;
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode; header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
  }
  try { socket.write(Buffer.concat([header, payload])); } catch (_) {}
}

// Heartbeat: derruba conexões mortas (celular que perdeu sinal) e mantém proxies abertos.
setInterval(() => {
  clients.forEach((c) => {
    if (!c.alive) { try { c.ws.destroy(); } catch (_) {} return; }
    c.alive = false;
    sendFrame(c.ws, 0x9, Buffer.alloc(0));
  });
}, 25000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('CaosBox Multiplayer relay ouvindo em ws://0.0.0.0:' + PORT);
});
