'use strict';

/**
 * cleaner.html 車割りバナーの純関数テスト。
 *
 * 対象：buildVehicleBannerHtml(vehicleBoard, vehicleNote, t)
 *  - slots が返ったとき：車の名前・運転者（／同乗者）が出る。
 *  - slots が無く vehicleNote==='OUT_OF_AREA' のとき：「本日は車の割り当てはありません」。
 *  - それ以外（slots 無し・note 無し）：'' を返す＝従来どおり非表示。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('cleaner.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', m[1])(mod);
const A = mod.exports;

assert.ok(typeof A.buildVehicleBannerHtml === 'function', 'buildVehicleBannerHtml が export されていない');

// キー→ラベルの簡易辞書。渡した map に無いキーはそのまま返す（t の既定と同じ）。
function makeT(map) {
  return function(k) { return (map && map[k] !== undefined) ? map[k] : k; };
}
const tJa = makeT({
  vehicleBannerTitle: '今日の車割り',
  vehicleDriver: 'ドライバー',
  vehiclePassenger: '同乗',
  vehicleSlotAM: '午前',
  vehicleSlotPM: '午後',
  vehicleSlotALL: '終日',
  vehicleLocationGARAGE: '倉庫',
  vehicleLocationIN_SERVICE: '稼働中',
  vehicleNoneToday: '本日は車の割り当てはありません'
});

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── slots が返ったとき：同乗者視点（運転者名が出る）───────────────────
test('同乗者：車名と運転者名が出る', function() {
  const board = { slots: [ {
    slot: 'AM', vehicleName: 'ハイエース1号', isDriver: false,
    driver: '田中運転', passengers: ['プサル'], location: 'GARAGE'
  } ] };
  const out = A.buildVehicleBannerHtml(board, null, tJa);
  assert.ok(out.indexOf('vehicle-banner-inner') >= 0, 'バナー本体が出る');
  assert.ok(out.indexOf('ハイエース1号') >= 0, '車の名前が出る');
  assert.ok(out.indexOf('田中運転') >= 0, '運転者の名前が出る');
  assert.ok(out.indexOf('同乗') >= 0, '役割（同乗）が出る');
  assert.ok(out.indexOf('午前') >= 0 && out.indexOf('倉庫') >= 0, 'スロット・場所が出る');
  assert.ok(out.indexOf('vehicle-banner-note') < 0, 'エリア外の注記は出ない');
});

// ── slots が返ったとき：運転者視点（同乗者名が出る）───────────────────
test('運転者：車名と同乗者名が出る', function() {
  const board = { slots: [ {
    slot: 'ALL', vehicleName: '軽バンA', isDriver: true,
    driver: '山田', passengers: ['A太', 'B子'], location: 'IN_SERVICE'
  } ] };
  const out = A.buildVehicleBannerHtml(board, null, tJa);
  assert.ok(out.indexOf('軽バンA') >= 0, '車の名前が出る');
  assert.ok(out.indexOf('ドライバー') >= 0, '役割（ドライバー）が出る');
  assert.ok(out.indexOf('A太, B子') >= 0, '同乗者名が並ぶ');
  assert.ok(out.indexOf('終日') >= 0 && out.indexOf('稼働中') >= 0, 'スロット・場所が出る');
});

// ── 複数スロット ──────────────────────────────────────────────────────
test('複数スロット：どちらの車名も出る', function() {
  const board = { slots: [
    { slot: 'AM', vehicleName: '車X', isDriver: false, driver: '運X', passengers: [], location: '' },
    { slot: 'PM', vehicleName: '車Y', isDriver: true,  driver: '自分', passengers: ['同Y'], location: '' }
  ] };
  const out = A.buildVehicleBannerHtml(board, null, tJa);
  assert.ok(out.indexOf('車X') >= 0 && out.indexOf('車Y') >= 0, '両方の車名が出る');
});

// ── HTML エスケープ（流し込みではなくエスケープされる）────────────────
test('車名・名前はエスケープされる', function() {
  const board = { slots: [ {
    slot: 'AM', vehicleName: '<b>危険</b>', isDriver: false,
    driver: '<i>運</i>', passengers: [], location: ''
  } ] };
  const out = A.buildVehicleBannerHtml(board, null, tJa);
  assert.ok(out.indexOf('<b>危険</b>') < 0, '生の HTML は入らない');
  assert.ok(out.indexOf('&lt;b&gt;') >= 0, 'エスケープされて入る');
});

// ── エリア外（⑦）：slots 無し＋vehicleNote='OUT_OF_AREA' ───────────────
test('エリア外：車に乗らない注記が出る（電車の語は使わない）', function() {
  const out = A.buildVehicleBannerHtml(null, 'OUT_OF_AREA', tJa);
  assert.ok(out.indexOf('vehicle-banner-note') >= 0, '注記のクラスが出る');
  assert.ok(out.indexOf('本日は車の割り当てはありません') >= 0, '注記の文言が出る');
  assert.ok(out.indexOf('電車') < 0, '「電車」の語は使わない（表示は廃止）');
  assert.ok(out.indexOf('vehicle-banner-inner') < 0, '車割り本体は出ない');
});
test('エリア外：slots が空配列でも注記が出る', function() {
  const out = A.buildVehicleBannerHtml({ slots: [] }, 'OUT_OF_AREA', tJa);
  assert.ok(out.indexOf('本日は車の割り当てはありません') >= 0, '注記が出る');
});

// ── 何も無いとき：'' を返す（従来どおり非表示）────────────────────────
test('slots 無し・note 無し → 空文字（非表示・従来どおり）', function() {
  assert.strictEqual(A.buildVehicleBannerHtml(null, null, tJa), '');
  assert.strictEqual(A.buildVehicleBannerHtml({ slots: [] }, null, tJa), '');
  assert.strictEqual(A.buildVehicleBannerHtml(undefined, undefined, tJa), '');
});
test('未知の vehicleNote は注記を出さない（OUT_OF_AREA だけ）', function() {
  assert.strictEqual(A.buildVehicleBannerHtml({ slots: [] }, 'SOMETHING_ELSE', tJa), '');
});

// ── 英語でも同じ構造で出る（文言はキー経由）──────────────────────────
test('英語の t でも車名・運転者が出る', function() {
  const tEn = makeT({
    vehicleBannerTitle: 'My Vehicle Today', vehicleDriver: 'Driver',
    vehiclePassenger: 'Passenger', vehicleSlotAM: 'Morning',
    vehicleNoneToday: 'No vehicle assigned today'
  });
  const board = { slots: [ {
    slot: 'AM', vehicleName: 'Van 1', isDriver: false, driver: 'Taro', passengers: [], location: ''
  } ] };
  const out = A.buildVehicleBannerHtml(board, null, tEn);
  assert.ok(out.indexOf('Van 1') >= 0 && out.indexOf('Taro') >= 0, '車名・運転者が出る');
  const note = A.buildVehicleBannerHtml(null, 'OUT_OF_AREA', tEn);
  assert.ok(note.indexOf('No vehicle assigned today') >= 0, '英語の注記が出る');
});

console.log('  (' + passed + ' passed)');
