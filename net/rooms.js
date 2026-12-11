'use strict';

const { randomBytes } = require('node:crypto');
const CODE = /^[0-9A-F]{10}$/;
const MAX_FRAME = 24 * 1024;

function makeRooms() {
  const rooms = new Map();

  function send(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }

  async function read(req) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_FRAME) throw new Error('Frame is too large');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  function notify(peer, type, data) {
    const stream = peer?.stream;
    if (!stream || stream.destroyed) return;
    if (stream.writableLength > MAX_FRAME * 4) { stream.destroy(); return; }
    stream.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function createSeat(role) { return { role, key: randomBytes(18).toString('hex'), stream: null, last: Date.now(), nextFrame: 0 }; }

  function release(room, peer) {
    if (room[peer.role] !== peer) return;
    room[peer.role] = null;
    if (peer.role === 'host') {
      rooms.delete(room.code);
      notify(room.guest, 'closed', {});
      room.guest?.stream?.end();
    } else notify(room.host, 'presence', { ready: false });
  }

  const reap = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      for (const peer of [room.host, room.guest]) {
        if (!peer) continue;
        if (!peer.stream && now - peer.last > 15000) release(room, peer);
        else peer.stream?.write(': keepalive\n\n');
      }
    }
  }, 5000);
  reap.unref();

  return async function route(req, res, url) {
    if (url.pathname !== '/coop') return false;
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) {
      send(res, 403, { error: 'Open multiplayer from the game website.' });
      return true;
    }
    const act = url.searchParams.get('act');
    const code = (url.searchParams.get('room') || '').toUpperCase();
    let room = CODE.test(code) ? rooms.get(code) : null;
    if (req.method === 'POST' && act === 'host') {
      if (rooms.size >= 128) { send(res, 503, { error: 'All rooms are in use. Try again shortly.' }); return true; }
      let id;
      do { id = randomBytes(5).toString('hex').toUpperCase(); } while (rooms.has(id));
      room = { code: id, host: createSeat('host'), guest: null };
      rooms.set(id, room);
      send(res, 201, { room: id, key: room.host.key });
      return true;
    }
    if (!room) { send(res, 404, { error: 'Room not found. Check the code with your host.' }); return true; }
    if (req.method === 'POST' && act === 'join') {
      if (room.guest) { send(res, 409, { error: 'This room already has two players.' }); return true; }
      room.guest = createSeat('guest');
      send(res, 200, { room: code, key: room.guest.key });
      return true;
    }
    const key = url.searchParams.get('key');
    const peer = [room.host, room.guest].find(entry => entry?.key === key);
    if (!peer) { send(res, 403, { error: 'This room session has ended.' }); return true; }
    const other = peer.role === 'host' ? room.guest : room.host;
    if (req.method === 'GET' && act === 'events') {
      if (peer.stream) { send(res, 409, { error: 'This player already has a connection.' }); return true; }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      peer.stream = res;
      notify(peer, 'presence', { ready: !!other?.stream });
      notify(other, 'presence', { ready: true });
      res.on('close', () => { peer.stream = null; release(room, peer); });
    } else if (req.method === 'POST' && act === 'frame') {
      const now = Date.now();
      if (!peer.stream || now < peer.nextFrame || Number(req.headers['content-length']) > MAX_FRAME) {
        send(res, 429, { error: 'Room update rate exceeded.' });
        return true;
      }
      peer.nextFrame = now + 22;
      try {
        const data = await read(req);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid room frame');
        notify(other, 'frame', data);
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
      } catch {
        send(res, 400, { error: 'Invalid room frame.' });
      }
    } else send(res, 405, { error: 'Room action is unavailable.' });
    return true;
  };
}

module.exports = { makeRooms };
