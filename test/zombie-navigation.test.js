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
for (const module of ['equipment-surfaces', 'navigation', 'map-details', 'map', 'zombie-model-data', 'zombie-model', 'zombies']) load(module);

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
  games.update(1.2, 0);
}

function simulate(pos, until, seconds = 25) {
  let hits = 0;
  const player = { pos, damage() { hits++; } };
  const game = { explosion() {}, onZombieKilled() {} };
  for (let frame = 0; frame < seconds * 60; frame++) {
    games.update(1 / 60, frame / 60);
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

test('bulkheads have collision while lifting and clear once the opening is tall enough', () => {
  reset();
  const door = games.doors.find(d => d.id === 'd1');
  games.openDoor(door);
  games.update(0.2, 0);
  assert.ok(door.opened);
  assert.equal(door.passable, false);
  assert.ok(games.segmentBlocked(0, -5, 0, -7, 1.5, 1.5));
  games.update(0.85, 1);
  assert.equal(door.passable, true);
  assert.ok(!games.segmentBlocked(0, -5, 0, -7, 1.5, 1.5));
});

test('bulkhead plaques update with power and retract with the door', () => {
  reset();
  const door = games.doors.find(d => d.id === 'decon-generator');
  assert.equal(door.plaque.map, door.lockedSign);
  assert.equal(door.lampMat.color.getHex(), door.lamps.locked);
  games.setPower(true);
  assert.equal(door.plaque.map, door.readySign);
  open(door.id);
  assert.equal(door.panel.visible, false);
  assert.equal(door.lampMat.color.getHex(), door.lamps.open);
  assert.ok(!games.raycastStatics.includes(door.panel));
  reset();
  assert.equal(door.panel.visible, true);
  assert.equal(door.plaque.map, door.lockedSign);
  assert.ok(games.raycastStatics.includes(door.panel));
});

test('player floor stays on the tunnel ramp and the west stairs without leaking outdoors', () => {
  const step = 0.43;
  for (const [x, z, y, expected] of [
    [0, 6.1, 0, true], [0, 9, -1.5, true], [2.1, 9, -1.5, false], [0, 12.1, -2.99, true],
    [-20, -22, 2.5, true], [-20, -19.75, 2.5, false], [-25.4, -24.1, 4.75, true],
    [-14.1, -25, 5, true], [14.05, -22.3, 5, false], [0, -14, 5, true], [0, -13.98, 5, false],
    [6.2, 4.5, 0.78, false],
  ]) assert.equal(games.hasPlayableFloor(x, z, y, step), expected, `${x}, ${y}, ${z}`);
});

test('the roof has one material surface and level floor rectangles meet without overlap', () => {
  const ray = new THREE.Raycaster(new THREE.Vector3(1.7, 5.75, -21.5), new THREE.Vector3(0, -1, 0), 0, 1.5);
  scene.updateMatrixWorld(true);
  assert.equal(ray.intersectObjects(games.raycastStatics, false).length, 1);
  const floors = games.walkSurfaces.filter(f => !f.axis);
  floors.forEach((floor, i) => {
    for (const other of floors.slice(i + 1)) {
      assert.ok(floor.y !== other.y || floor.x1 >= other.x2 || floor.x2 <= other.x1 ||
        floor.z1 >= other.z2 || floor.z2 <= other.z1, JSON.stringify([floor, other]));
    }
  });
});

test('the service shortcut links the lab to storage without opening Security doors', () => {
  reset();
  const z = zombies.spawnAtVent({ x: 12.25, y: 0, z: -16 }, 'runner', 5);
  const target = { x: 12.25, y: 0, z: -0.9 };
  assert.equal(simulate(target, null, 3), 0);
  assert.ok(z.zc < -14.5);
  open('service');
  assert.ok(simulate(target, hits => hits > 0, 11), JSON.stringify([z.x, z.y, z.zc]));
  assert.ok(z.zc > -3);
});

test('the Decontamination loop links Storage and Generator through separate bulkheads', () => {
  reset();
  open('d2');
  const z = zombies.spawnAtVent({ x: 19.75, y: 0, z: 0.38 }, 'runner', 5);
  const decon = { x: 23.75, y: 0, z: -9.72 };
  assert.equal(simulate(decon, null, 3), 0);
  assert.equal(games.rooms.H.accessible, false);
  open('decon-storage');
  assert.ok(simulate(decon, hits => hits > 0, 12), JSON.stringify([z.x, z.y, z.zc]));
  assert.equal(games.rooms.H.accessible, true);
  assert.equal(games.rooms.E.accessible, false);

  const generator = { x: 24, y: 0, z: -19.5 };
  assert.equal(simulate(generator, null, 3), 0);
  open('decon-generator');
  assert.ok(simulate(generator, hits => hits > 0, 12), JSON.stringify([z.x, z.y, z.zc]));
  assert.equal(games.rooms.E.accessible, true);
  assert.equal(games.doors.find(door => door.id === 'pd1').opened, false);
});

test('Pump Gallery provides a second route to the vault without opening the original vault gate', () => {
  reset();
  open('d4');
  const z = zombies.spawnAtVent({ x: 0, y: -3, z: 29.8 }, 'runner', 5);
  const gallery = { x: 3.5, y: -3, z: 37.5 };
  assert.equal(simulate(gallery, null, 3), 0);
  assert.equal(games.rooms.J.accessible, false);
  open('pump-access');
  assert.ok(simulate(gallery, hits => hits > 0, 12), JSON.stringify([z.x, z.y, z.zc]));
  assert.equal(games.rooms.J.accessible, true);

  const vault = { x: 19.9, y: -3, z: 23.2 };
  assert.equal(simulate(vault, null, 4), 0);
  open('pump-return');
  assert.ok(simulate(vault, hits => hits > 0, 21), JSON.stringify([z.x, z.y, z.zc]));
  assert.equal(games.rooms.G.accessible, true);
  assert.equal(games.doors.find(door => door.id === 'pd2').opened, false);
  assert.equal(z.y, -3);
});

test('the Supply Annex is a distinct route from Storage to Decontamination', () => {
  reset();
  const z = zombies.spawnAtVent({ x: 20.2, y: 0, z: 0 }, 'runner', 4);
  const annex = { x: 25.5, y: 0, z: 0 };
  assert.equal(simulate(annex, null, 3), 0);
  open('annex-entry');
  assert.ok(simulate(annex, hits => hits > 0, 10));
  const decon = { x: 25.5, y: 0, z: -8 };
  assert.equal(simulate(decon, null, 4), 0);
  games.setPower(true);
  open('annex-return');
  assert.ok(simulate(decon, hits => hits > 0, 10));
  assert.equal(games.doors.find(d => d.id === 'decon-storage').opened, false);
});

test('Beacons rally nearby infected and a chill interrupts their warning', () => {
  reset();
  const player = { x: 0, y: 0, z: 2 };
  const make = (type, x, zc) => {
    const z = zombies.spawnAtVent({ x, y: 0, z: zc }, type, 7);
    z.x = x; z.y = 0; z.zc = zc;
    z.group.position.set(x, 0, zc);
    z.speed = 0;
    z.state = 'chase';
    return z;
  };
  const beacon = make('beacon', 1, -1.9);
  const runner = make('runner', 2.1, -2.5);
  beacon.signalCd = 0;
  assert.ok(simulate(player, () => beacon.state === 'signal', 0.4));
  assert.ok(simulate(player, () => runner.enrageT > 0, 1));
  beacon.signalCd = 0;
  assert.ok(simulate(player, () => beacon.state === 'signal', 0.4));
  runner.enrageT = 0;
  zombies.chill(beacon, 1.3);
  simulate(player, null, 0.9);
  assert.equal(beacon.state, 'chase');
  assert.ok(runner.enrageT <= 0);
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

test('repaired planks can break again and keep the visible plank count in sync', () => {
  reset();
  const window = games.windows[0];
  games.breakBarricade(window);
  games.breakBarricade(window);
  assert.equal(window.count, 3);
  const plank = window.planks[4];
  games.restorePlank(window, plank);
  window.count++;
  games.breakBarricade(window);
  assert.ok(plank.fallT > 0 && plank.mesh.visible);
  games.update(0.45, 0.45);
  assert.equal(window.count, 3);
  assert.equal(window.planks.filter(p => p.mesh.visible).length, window.count);
  assert.ok(games.splinters.some(s => s.mesh.visible));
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
