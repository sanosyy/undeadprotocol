'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const THREE = require('../js/vendor/three.min.js');

const context = vm.createContext({ THREE, atob });
context.window = context;
const load = name => vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), context);
load('utils');
const UP = context.UP;
UP.Tex = new Proxy({}, { get: () => () => new THREE.Texture() });
UP.Audio = new Proxy({}, { get: () => () => {} });
for (const module of ['navigation', 'map', 'zombie-model-data', 'zombie-model', 'zombies']) load(module);

const scene = new THREE.Scene();
UP.Map.build(scene);
UP.Zombies.init(scene);
const games = UP.Map;
const zombies = UP.Zombies;

function reset() {
  zombies.clear();
  games.resetDynamic();
}

function open(...ids) {
  for (const id of ids) games.openDoor(games.doors.find(door => door.id === id));
}

function simulate(pos, until, seconds = 25) {
  let hits = 0;
  const player = { pos, damage() { hits++; } };
  const game = { explosion() {}, onZombieKilled() {} };
  for (let frame = 0; frame < seconds * 60; frame++) {
    zombies.update(1 / 60, player, game);
    if (until?.(hits)) return true;
  }
  return until ? false : hits;
}

test('every window breaks, vaults and releases its barricade slot', () => {
  for (const win of games.windows) {
    reset();
    open(...games.doors.map(door => door.id));
    const pos = { x: win.cx - win.outX * 3.7, y: 0, z: win.cz - win.outZ * 3.7 };
    const z = zombies.spawnAtWindow(win, 'regular', 1);
    assert.ok(simulate(pos, () => z.win === null, 11), win.id);
    assert.equal(win.count, 0, win.id);
    assert.equal(win.queue, 0, win.id);
    assert.ok(!z.win && UP.Navigation.clear(z.x, z.y, z.zc, z.x, z.y, z.zc), win.id);
  }
});

test('a locked bulkhead blocks the horde until opened', () => {
  reset();
  const z = zombies.spawnAtVent({ x: 0, y: 0, z: -4.9 }, 'runner', 5);
  const pos = { x: 0, y: 0, z: -7 };
  assert.equal(simulate(pos, null, 3), 0);
  assert.ok(z.zc > -5.5);
  open('d1');
  assert.ok(simulate({ x: 0, y: 0, z: -8.8 }, hits => hits > 0, 3));
  assert.ok(z.zc < -6);
});

test('infected go around the lab bench without attacking through it', () => {
  reset();
  const z = zombies.spawnAtVent({ x: -6.2, y: 0, z: -16.65 }, 'regular', 4);
  const pos = { x: -6.2, y: 0, z: -19.35 };
  assert.ok(simulate(pos, hits => hits > 0, 12), JSON.stringify([z.x, z.y, z.zc, z.state]));
  assert.ok(z.zc < -18.75);
});

test('both directions of the tunnel ramp connect to the ground floor', () => {
  reset();
  open('d4', 'pd2');
  const z = zombies.spawnAtVent({ x: 0, y: 0, z: 4 }, 'runner', 5);
  assert.ok(simulate({ x: 5, y: -3, z: 20 }, hits => hits > 0, 11), JSON.stringify([z.x, z.y, z.zc]));
  assert.ok(simulate({ x: 0, y: 0, z: 3 }, hits => hits > 0, 11));
  assert.ok(z.y > -0.1);
});

test('the rooftop route uses the west stairwell in both directions', () => {
  reset();
  open('d5', 'pd3');
  const z = zombies.spawnAtVent({ x: -12.5, y: 0, z: -22 }, 'runner', 5);
  assert.ok(simulate({ x: -10, y: 5, z: -23 }, hits => hits > 0, 24), JSON.stringify([z.x, z.y, z.zc]));
  assert.ok(z.y > 4.95);
  assert.ok(simulate({ x: -12.5, y: 0, z: -22 }, hits => hits > 0, 24), JSON.stringify([z.x, z.y, z.zc]));
  assert.ok(z.y < 0.1);
});

test('killing, recycling and reusing a barricade zombie releases exactly one slot', () => {
  reset();
  const window = games.windows[0];
  const z = zombies.spawnAtWindow(window, 'regular', 1);
  assert.ok(simulate({ x: 0, y: 0, z: 0 }, () => z.state === 'breakPlank', 4));
  assert.equal(window.queue, 1);
  zombies.damage(z, 999, 'body');
  assert.equal(window.queue, 0);
  simulate({ x: 0, y: 0, z: 0 }, null, 2);
  assert.equal(window.queue, 0);
  assert.equal(zombies.spawnAtVent({ x: 1, y: 0, z: 0 }, 'armored', 6), z);
  assert.ok(simulate({ x: 0, y: 0, z: 0 }, hits => hits > 0, 3));
});

test('the visible model uses a moving head and body hitbox after spawning', () => {
  reset();
  const pos = { x: 0, y: 0, z: 0 };
  const z = zombies.spawnAtVent(pos, 'regular', 1);
  assert.equal(zombies.hitMeshes().length, 0);
  assert.ok(simulate({ x: 0, y: 0, z: 2 }, () => z.state === 'attack', 2));
  const hits = zombies.hitMeshes();
  const head = hits.find(mesh => mesh.userData.part === 'head');
  const center = head.getWorldPosition(new THREE.Vector3());
  const ray = new THREE.Raycaster(center.clone().add(new THREE.Vector3(0, 0, 3)), new THREE.Vector3(0, 0, -1));
  assert.equal(ray.intersectObjects(hits)[0].object.userData.part, 'head');
});

test('a horde crosses the same open route without getting stuck at the bulkhead', () => {
  reset();
  open('d1');
  const horde = Array.from({ length: 26 }, (_, i) => zombies.spawnAtVent({ x: (i % 5 - 2) * 0.8,
    y: 0, z: -3 + Math.floor(i / 5) * 0.8 }, ['regular', 'runner', 'armored'][i % 3], 8));
  assert.ok(simulate({ x: 0, y: 0, z: -15 }, () => horde.every(z => z.zc < -8), 14));
});
