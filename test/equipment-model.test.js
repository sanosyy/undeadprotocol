'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const THREE = require('../js/vendor/three.min.js');

const context = vm.createContext({ THREE, atob });
context.window = context;
for (const name of ['utils', 'equipment-model-data', 'equipment-surfaces', 'equipment-model', 'weapons']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), context);
}
const { Equipment, Weapons } = context.UP;

test('every weapon uses the same authored geometry in the view model and on display', () => {
  for (const def of Object.values(Weapons.DEFS)) {
    const display = Weapons.buildModel(def);
    const held = Weapons.buildModel(def, 1, true);
    assert.equal(display.userData.parts.body.geometry, held.userData.parts.body.geometry, def.id);
    assert.ok(held.userData.muzzle.position.z < 0, def.id);
    assert.ok(held.userData.sightY > 0, def.id);
    for (const part of Object.values(held.userData.parts)) {
      part.geometry.computeBoundingBox();
      assert.ok(part.geometry.index.count > 0 && !part.geometry.boundingBox.isEmpty(), `${def.id}: ${part.name}`);
    }
  }
});

test('a pistol slide cycles and its magazine leaves and returns on reload', () => {
  const gun = Weapons.buildModel(Weapons.DEFS.m1911, 0, true);
  const { action, mag } = gun.userData.parts;
  const startZ = action.position.z, startY = mag.position.y;
  Equipment.startShot(gun);
  Equipment.animateWeapon(gun, 1 / 60);
  assert.ok(action.position.z > startZ);
  Equipment.animateWeapon(gun, 1, 0.4);
  assert.equal(mag.visible, false);
  assert.ok(mag.position.y < startY - 0.15);
  Equipment.animateWeapon(gun, 0.01, 0);
  assert.equal(action.position.z, startZ);
  assert.equal(mag.position.y, startY);
  assert.equal(mag.visible, true);
});

test('the shotgun pump and loading shell animate independently', () => {
  const gun = Weapons.buildModel(Weapons.DEFS.shotgun, 0, true);
  const { action, load } = gun.userData.parts;
  const startZ = action.position.z;
  Equipment.startShot(gun);
  Equipment.animateWeapon(gun, 0.15);
  Equipment.animateWeapon(gun, 0.01);
  assert.ok(action.position.z > startZ + 0.07);
  Equipment.animateWeapon(gun, 1);
  Equipment.animateWeapon(gun, 0.01, 0.45, 2);
  assert.equal(action.position.z, startZ);
  assert.equal(load.visible, true);
  Equipment.animateWeapon(gun, 0.01, 1, 2);
  assert.equal(load.visible, false);
});

test('cabinets power on, vend a vial and return the hatch to its original position', () => {
  for (const perk of ['revive', 'quick', 'overcharge']) {
    const cabinet = Equipment.buildCabinet(perk, 0x66aaff);
    const { hatch, rotor, vial } = cabinet.parts;
    const home = hatch.position.y;
    Equipment.animateCabinet(cabinet, false, 0.2, 0);
    assert.equal(rotor.rotation.z, 0);
    Equipment.animateCabinet(cabinet, true, 0.2, 0.2);
    assert.ok(rotor.rotation.z < 0);
    assert.ok(cabinet.glowMat.emissiveIntensity > 0.3);
    cabinet.dispense = 0;
    Equipment.animateCabinet(cabinet, true, 0.6, 0.8);
    assert.equal(vial.visible, true);
    assert.ok(hatch.position.y > home + 0.15);
    Equipment.animateCabinet(cabinet, true, 0.65, 1.45);
    assert.equal(cabinet.dispense, -1);
    assert.equal(vial.visible, false);
    assert.equal(hatch.position.y, home);
  }
});

test('each perk uses a different topper mesh with the shared vending mechanisms', () => {
  const perks = ['revive', 'jug', 'quick', 'rapid', 'overcharge', 'stamin', 'deadeye', 'scav'];
  const bodies = new Set();
  for (const id of perks) {
    const cabinet = Equipment.buildCabinet(id, 0x66aaff);
    assert.ok(cabinet.parts.body.geometry.index.count > 0, id);
    bodies.add(cabinet.parts.body.geometry);
  }
  assert.equal(bodies.size, perks.length);
});
