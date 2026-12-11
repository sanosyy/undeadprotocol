'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const THREE = require('../js/vendor/three.min.js');

function fixture(surfaces, colliders = []) {
  const events = new Map();
  const document = {
    addEventListener(name, listener) { events.set(name, listener); },
    createElement() {
      return { getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }) };
    },
  };
  const context = vm.createContext({ THREE, document });
  context.window = context;
  for (const name of ['utils', 'map', 'player']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', name + '.js'), 'utf8'), context);
  }
  const { UP } = context;
  UP.Game = { state: 'playing' };
  UP.Settings = { values: { fov: 70 } };
  UP.Machines = { box: null };
  UP.HUD = { setScope() {}, setCrosshair() {} };
  UP.Audio = { step() {}, jump() {}, land() {}, updateListener() {} };
  UP.Map.walkSurfaces = UP.Map.floors = surfaces;
  UP.Map.colliders = colliders;

  const player = UP.Player;
  player.init(new THREE.PerspectiveCamera(), new THREE.Scene());
  return {
    UP,
    player,
    place(x, y, z) {
      player.pos.set(x, y, z);
      player.safeX = x; player.safeY = y; player.safeZ = z;
      player.onGround = true;
    },
    key(code, down = true) { events.get(down ? 'keydown' : 'keyup')({ code, preventDefault() {} }); },
    tick(frames = 1) { for (let i = 0; i < frames; i++) player.update(1 / 60); },
  };
}

const ground = { x1: -8, x2: 12, z1: -8, z2: 8, y: 0 };
const splitLevel = height => [
  { ...ground, y: -3 },
  { ...ground, x2: 1.2, y: height },
];

test('a high ledge drops onto the lower playable floor and movement continues', () => {
  const { player, place, key, tick } = fixture(splitLevel(2));
  place(0.4, 2, 0);
  key('KeyD');
  tick(120);
  assert.ok(player.pos.x > 5);
  assert.equal(player.pos.y, -3);
  assert.equal(player.onGround, true);
});

test('the edge of a prop blocks entry before recovery is needed', () => {
  const prop = { x1: 1.4, x2: 2.4, y1: -3, y2: -1.15, z1: -0.6, z2: 0.6 };
  const { player, place, key, tick } = fixture(splitLevel(-0.1), [prop]);
  place(0.4, -0.1, 0);
  key('KeyD');
  tick(60);
  key('KeyD', false);
  tick(85);
  assert.ok(player.pos.x > 1.06 && player.pos.x <= 1.2);
  assert.equal(player.pos.y, -0.1);
  assert.equal(player.onGround, true);
  key('KeyA');
  tick(25);
  assert.ok(player.pos.x < 0.5);
});

test('jumping into a low prop stops at its face and keeps the current position', () => {
  const crate = { x1: 2, x2: 3, y1: 0, y2: 0.48, z1: -0.6, z2: 0.6 };
  const { player, place, key, tick } = fixture([ground], [crate]);
  place(1.3, 0, 0);
  key('KeyD');
  key('Space');
  tick(60);
  assert.ok(player.pos.x > 1.55 && player.pos.x <= 1.66);
  assert.equal(player.pos.y, 0);
  assert.equal(player.onGround, true);
});

test('a drop outside the playable floor lands at the last safe position', () => {
  const { player, place, key, tick } = fixture([ground]);
  place(1, 0, 1);
  player.pos.set(13, -0.7, 0);
  player.vel.y = -3;
  player.onGround = false;
  tick();
  assert.deepEqual(player.pos.toArray(), [1, 0, 1]);
  assert.equal(player.onGround, true);
  key('Space');
  tick(5);
  assert.ok(player.pos.y > 0.25);
});

test('holding C crouches, sprinting into C slides, and a wall stops the slide', () => {
  const wall = { x1: -3, x2: 3, y1: 0, y2: 3, z1: -3.7, z2: -3.5 };
  const { player, place, key, tick } = fixture([ground], [wall]);
  place(0, 0, 0);
  key('KeyC');
  tick(16);
  assert.ok(player.crouch && !player.slideT && player.camera.position.y < 1.22);
  key('KeyC', false);
  tick(32);
  assert.equal(player.crouch, false);
  key('KeyW');
  key('ShiftLeft');
  tick(24);
  assert.equal(player.sprinting, true);
  key('KeyC');
  tick();
  assert.ok(player.slideT > 0 && player.crouch && player.vel.z < -8 && !player.sprinting);
  tick(25);
  assert.equal(player.slideT, 0);
  assert.ok(player.crouch && player.pos.z > -3.17);
  key('KeyC', false);
  key('KeyW', false);
  key('ShiftLeft', false);
  tick(32);
  assert.equal(player.crouch, false);
});

test('guest health stays at the latest value received from the host', () => {
  const { UP, player, place, tick } = fixture([ground]);
  place(0, 0, 0);
  UP.Coop = { isGuest: () => true };
  player.health = 70;
  tick(30);
  assert.equal(player.health, 70);
  UP.Coop = { isGuest: () => false };
  tick(30);
  assert.ok(player.health > 70);
});
