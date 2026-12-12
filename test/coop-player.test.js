'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const THREE = require('../js/vendor/three.min.js');

function players() {
  const context = vm.createContext({ THREE });
  context.window = context;
  for (const name of ['utils', 'weapons', 'player', 'coop-player', 'coop-prep']) {
    const file = path.join(__dirname, '..', 'js', name + '.js');
    vm.runInContext(fs.readFileSync(file, 'utf8'), context);
  }
  const { UP } = context;
  UP.Game = { time: 0, effects: { DOUBLE: 0 } };
  UP.Map = { segmentBlocked: () => false };
  return { UP, host: UP.Player, guest: UP.CoopPlayer.create(), rules: UP.CoopPlayer };
}

test('partner combat awards and purchases use only the partner balance', () => {
  const { host, guest } = players();
  assert.equal(guest.addPoints(10, true), 10);
  assert.equal(guest.addPoints(100), 100);
  assert.equal(guest.pointsEarned, 110);
  assert.equal(guest.spend(510), true);
  assert.equal(guest.spend(101), false);
  assert.equal(guest.points, 100);
  assert.equal(host.points, 500);
  assert.equal(host.pointsEarned, 0);
});

test('the partner starts with one pistol and fills the empty slot on the first purchase', () => {
  const { guest } = players();
  assert.equal(guest.curWeapon().def.id, 'm1911');
  assert.equal(guest.slots[1], null);
  assert.equal(guest.giveWeapon('ranger'), 1);
  assert.equal(guest.curWeapon().def.id, 'ranger');
  assert.equal(guest.slots[0].def.id, 'm1911');
});

test('a co-op kit needs agreement and proximity, and pays out once per break', () => {
  const { UP, host, guest } = players();
  const prep = UP.CoopPrep.create(3);
  host.announce = () => {};
  UP.CoopPrep.supply(prep, host, guest, 1, 2);
  assert.equal(prep.kit, 0);
  guest.pos.x = 6;
  UP.CoopPrep.supply(prep, host, guest, 2, 2);
  assert.equal(prep.kit, 0);
  guest.pos.x = 1.15;
  UP.CoopPrep.supply(prep, host, guest, 2, 2);
  UP.CoopPrep.supply(prep, host, guest, 2, 2);
  assert.equal(prep.kit, 2);
  assert.equal(host.armor, 25);
  assert.equal(guest.armor, 25);
});

test('the repair relay only awards points when both players repair', () => {
  const { UP, host, guest } = players();
  UP.HUD = { floatPoints() {}, announce() {} };
  const prep = UP.CoopPrep.create(3);
  UP.CoopPrep.repair(prep, host, guest, host);
  UP.CoopPrep.repair(prep, host, guest, host);
  assert.equal(host.points, 500);
  UP.CoopPrep.repair(prep, host, guest, guest);
  UP.CoopPrep.repair(prep, host, guest, guest);
  assert.equal(host.points, 575);
  assert.equal(guest.points, 575);
});

test('downed players require an uninterrupted, unobstructed revive and can bleed out', () => {
  const { UP, host, guest, rules } = players();
  host.announce = () => {};
  guest.damage(200);
  assert.equal(guest.dead, true);
  assert.equal(guest.bleed, 25);
  for (let i = 0; i < 60; i++) rules.tickDowned(guest, host, true, 1 / 60);
  assert.ok(guest.reviveProgress > 0.9);
  UP.Map.segmentBlocked = () => true;
  rules.tickDowned(guest, host, true, 1 / 60);
  assert.equal(guest.reviveProgress, 0);
  UP.Map.segmentBlocked = () => false;
  for (let i = 0; i < 121; i++) rules.tickDowned(guest, host, true, 1 / 60);
  assert.equal(guest.dead, false);
  assert.equal(guest.health, 50);
  guest.damage(200);
  for (let i = 0; i < 26; i++) rules.tickDowned(guest, host, false, 1);
  assert.equal(guest.bleed, 0);
  assert.equal(guest.dead, true);
  assert.equal(rules.canRevive(host, guest), false);
});
