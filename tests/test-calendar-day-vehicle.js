'use strict';

/**
 * pc-calendar.js の「日の詳細」のドライバー・車（表示専用）の純関数テスト。
 * 計画：本体 cleaninghub docs/plans/2026-12-27-calendar-hub.md。
 * - slotLabel_：AM/PM/ALL の日本語ラベル。
 * - buildVehicleRows_：getVehicleBoard の vehicles → 1台=1行（配車タブと同じ表示ロジック）。
 *   ALL があればその運転者／無ければ 午前・午後を併記。passengers は全コマ重複なし。hasData フラグ。
 * データはすべて架空の仮名（スタッフA〜D・V01〜・タイムズP）。実在名は使わない。読み取りのみ。
 */

const assert = require('assert');
const C = require('./_webroot').webRequire('pc-calendar.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\ncalendar-day-vehicle — slotLabel_');
test('slotLabel_：AM=午前 / PM=午後 / ALL=終日 / その他はそのまま', function () {
  assert.strictEqual(C.slotLabel_('AM'), '午前');
  assert.strictEqual(C.slotLabel_('PM'), '午後');
  assert.strictEqual(C.slotLabel_('ALL'), '終日');
  assert.strictEqual(C.slotLabel_(''), '');
});

function sampleBoard() {
  return {
    ok: true,
    vehicles: [
      { vehicleId: 'V01', name: '白の軽', type: 'OWNED',
        allSlot: { driver: 'スタッフA', passengers: ['スタッフB', 'スタッフC'] }, amSlot: null, pmSlot: null },
      { vehicleId: 'V02', name: '青の車', type: 'OWNED', allSlot: null,
        amSlot: { driver: 'スタッフB', passengers: ['スタッフA'] },
        pmSlot: { driver: 'スタッフC', passengers: ['スタッフA', 'スタッフD'] } },
      { vehicleId: 'CARSHARE', type: 'CARSHARE', carshareLabel: 'タイムズP',
        allSlot: { driver: 'スタッフD', passengers: [] }, amSlot: null, pmSlot: null },
      { vehicleId: 'V03', name: '空の車', type: 'OWNED', allSlot: null, amSlot: null, pmSlot: null }
    ]
  };
}

console.log('\ncalendar-day-vehicle — buildVehicleRows_');

test('ALL コマ：その運転者・乗せる人をそのまま出す', function () {
  var rows = C.buildVehicleRows_(sampleBoard());
  var v01 = rows[0];
  assert.strictEqual(v01.name, '白の軽');
  assert.strictEqual(v01.driver, 'スタッフA');
  assert.deepStrictEqual(v01.passengers, ['スタッフB', 'スタッフC']);
  assert.strictEqual(v01.hasData, true);
});

test('午前・午後：運転者を併記し、乗せる人は重複なくまとめる', function () {
  var v02 = C.buildVehicleRows_(sampleBoard())[1];
  assert.strictEqual(v02.driver, '午前: スタッフB / 午後: スタッフC');
  assert.deepStrictEqual(v02.passengers, ['スタッフA', 'スタッフD']); // A は重複を除く
  assert.strictEqual(v02.hasData, true);
});

test('カーシェア：名前は carshareLabel を使う', function () {
  var cs = C.buildVehicleRows_(sampleBoard())[2];
  assert.strictEqual(cs.name, 'タイムズP');
  assert.strictEqual(cs.driver, 'スタッフD');
  assert.deepStrictEqual(cs.passengers, []);
  assert.strictEqual(cs.hasData, true);
});

test('割り当てのない車：hasData=false・driver 空', function () {
  var v03 = C.buildVehicleRows_(sampleBoard())[3];
  assert.strictEqual(v03.hasData, false);
  assert.strictEqual(v03.driver, '');
  assert.deepStrictEqual(v03.passengers, []);
});

test('空入力でも落ちない', function () {
  assert.deepStrictEqual(C.buildVehicleRows_(null), []);
  assert.deepStrictEqual(C.buildVehicleRows_({}), []);
  assert.deepStrictEqual(C.buildVehicleRows_({ vehicles: [] }), []);
});

console.log('\n' + passed + ' checks passed');
console.log('OK: test-calendar-day-vehicle すべてのチェックが通りました');
