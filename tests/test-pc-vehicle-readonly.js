'use strict';

/**
 * pc-vehicle.js（配車タブ）の読み取り専用の要約ロジックのテスト。
 * 画面方針（2026-12-10 決定）：配車の編集はオペレーター②へ一本化し、PC の配車タブは
 * 1台1行の表示のみにする。終日（ALL）も午前/午後（AM/PM）も、その車の内容として1つにまとめる。
 * - summarizeVehicle_：1台分を {name, driver, passengers, hasData} にまとめる（純関数）。
 * - slotsOf_：値のある枠（ALL/AM/PM）だけを順に返す。
 */

const assert = require('assert');
const { summarizeVehicle_, slotsOf_, slotLabel_ } = require('./_webroot').webRequire('pc-vehicle.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\nslotsOf_');
test('値のある枠だけを ALL→AM→PM の順で返す', function () {
  var v = { amSlot: { driver: 'A' }, pmSlot: { driver: 'B' } };
  assert.deepStrictEqual(slotsOf_(v).map(function (s) { return s.slot; }), ['AM', 'PM']);
  var v2 = { allSlot: { driver: 'X' }, pmSlot: { driver: 'B' } };
  assert.deepStrictEqual(slotsOf_(v2).map(function (s) { return s.slot; }), ['ALL', 'PM']);
  assert.deepStrictEqual(slotsOf_({}).length, 0);
});

console.log('\nsummarizeVehicle_');
test('終日（ALL）の行は、その車の内容としてまとめて出す', function () {
  var s = summarizeVehicle_({ vehicleId: 'V01', name: '白タント', allSlot: { driver: '黒木', passengers: ['野口', 'プサル'] } });
  assert.strictEqual(s.name, '白タント');
  assert.strictEqual(s.driver, '黒木');
  assert.deepStrictEqual(s.passengers, ['野口', 'プサル']);
  assert.strictEqual(s.hasData, true);
});

test('午前/午後が同じ運転手なら1人として出す・乗せる人は重複なしでまとめる', function () {
  var s = summarizeVehicle_({
    vehicleId: 'V02', name: '黒エクストレイル',
    amSlot: { driver: '黒木', passengers: ['野口'] },
    pmSlot: { driver: '黒木', passengers: ['野口', 'プサル'] }
  });
  assert.strictEqual(s.driver, '黒木');
  assert.deepStrictEqual(s.passengers, ['野口', 'プサル']);
});

test('午前/午後で運転手が違えばコマ名付きでまとめる', function () {
  var s = summarizeVehicle_({
    vehicleId: 'V03', name: 'V3',
    amSlot: { driver: '黒木' },
    pmSlot: { driver: '野口' }
  });
  assert.strictEqual(s.driver, slotLabel_('AM') + ': 黒木 / ' + slotLabel_('PM') + ': 野口');
});

test('片方だけ運転手ありなら、その1人を出す', function () {
  var s = summarizeVehicle_({ vehicleId: 'V04', name: 'V4', amSlot: { driver: '黒木' }, pmSlot: { driver: '' } });
  assert.strictEqual(s.driver, '黒木');
});

test('割り当てが無ければ driver は空（画面側で「未設定」にする）', function () {
  var s = summarizeVehicle_({ vehicleId: 'V05', name: 'V5' });
  assert.strictEqual(s.driver, '');
  assert.deepStrictEqual(s.passengers, []);
  assert.strictEqual(s.hasData, false);
});

test('カーシェアはラベルを車名にする', function () {
  var s = summarizeVehicle_({ vehicleId: 'CARSHARE', carshareLabel: 'タイムズ A', allSlot: { driver: '黒木' } });
  assert.strictEqual(s.name, 'タイムズ A');
  assert.strictEqual(s.driver, '黒木');
});

console.log('\n' + passed + ' passed');
