'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const test = require('node:test');
const { makeRooms } = require('../net/rooms');

test('private rooms relay frames only between their two seats and release room codes when the host leaves', { timeout: 5000 }, async () => {
  const rooms = makeRooms();
  const server = http.createServer((req, res) => rooms(req, res, new URL(req.url, 'http://localhost')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/coop`;
  const timeout = AbortSignal.timeout(4500);
  const fetchRoom = (act, seat = {}, opts = {}) => {
    const params = new URLSearchParams({ act });
    if (seat.room) params.set('room', seat.room);
    if (seat.key) params.set('key', seat.key);
    return fetch(`${base}?${params}`, { method: 'POST', signal: timeout, ...opts });
  };

  async function events(seat, signal) {
    const res = await fetchRoom('events', seat, { method: 'GET', signal: AbortSignal.any([timeout, signal]) });
    assert.equal(res.status, 200);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    return async () => {
      while (!buf.includes('\n\n')) {
        const part = await reader.read();
        assert.equal(part.done, false, 'The room stream ended before the next event');
        buf += part.value;
      }
      const stop = buf.indexOf('\n\n');
      const event = buf.slice(0, stop).split('\n');
      buf = buf.slice(stop + 2);
      return [event[0].slice(7), JSON.parse(event[1].slice(6))];
    };
  }

  const hostConn = new AbortController(), guestConn = new AbortController();
  try {
    assert.equal((await fetchRoom('host', {}, { headers: { Origin: 'https://other.example' } })).status, 403);
    const create = await fetchRoom('host');
    assert.equal(create.status, 201);
    const host = await create.json();
    assert.match(host.room, /^[0-9A-F]{10}$/);
    const fromHost = await events(host, hostConn.signal);
    assert.deepEqual(await fromHost(), ['presence', { ready: false }]);

    const join = await fetchRoom('join', { room: host.room });
    assert.equal(join.status, 200);
    const guest = await join.json();
    assert.notEqual(guest.key, host.key);
    assert.equal((await fetchRoom('join', { room: host.room })).status, 409);
    const fromGuest = await events(guest, guestConn.signal);
    assert.deepEqual(await fromGuest(), ['presence', { ready: true }]);
    assert.deepEqual(await fromHost(), ['presence', { ready: true }]);
    assert.equal((await fetchRoom('frame', { room: host.room, key: 'wrong' }, { body: '{}' })).status, 403);
    assert.equal((await fetchRoom('frame', host, { body: '{"round":1}' })).status, 204);
    assert.deepEqual(await fromGuest(), ['frame', { round: 1 }]);
    assert.equal((await fetchRoom('frame', guest, { body: '{"shots":[]}' })).status, 204);
    assert.deepEqual(await fromHost(), ['frame', { shots: [] }]);

    hostConn.abort();
    assert.deepEqual(await fromGuest(), ['closed', {}]);
    assert.equal((await fetchRoom('join', { room: host.room })).status, 404);
  } finally {
    hostConn.abort();
    guestConn.abort();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
