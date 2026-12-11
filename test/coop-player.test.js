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
  for (const name of ['utils', 'weapons', 'player', 'coop-player']) {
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
