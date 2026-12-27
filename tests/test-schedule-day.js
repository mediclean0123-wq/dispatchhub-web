'use strict';

/**
 * pc-calendar.js の「日ビュー」（表示専用）の純関数テスト。
 * 計画：本体リポジトリ docs/plans/2026-12-27-calendar-hub.md（第1段階）。
 * - buildDayRows_：getScheduleRange の byDate（単日）から表示用の行と件数を作る。
 *   並び＝エリア→順番→物件名（キャンセルは最後）／件数はキャンセル除外／未割当フラグ。
 * データはすべて架空の仮名（A〜C・P1〜P4・北/南）。実在の物件名・担当者名は使わない。
 */

const assert = require('assert');
const C = require('./_webroot').webRequire('pc-calendar.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

function sampleByDate() {
  return {
    '2026-12-29': { items: [
      { propertyName: 'P2', staff: 'B', area: '北', order: 2 },
      { propertyName: 'P1', staff: '',  area: '北', order: 1 },                 // 未割当
      { propertyName: 'P3', staff: 'C', area: '南', order: 1, isSameDayIn: true },
      { propertyName: 'P4', staff: 'A', area: '北', order: 3, cancelled: true } // キャンセル
    ] }
  };
}

console.log('\nschedule-day — buildDayRows_');

test('件数：キャンセルを除いて 件数/担当あり/担当なし を数える', function () {
  var d = C.buildDayRows_(sampleByDate(), '2026-12-29');
  assert.strictEqual(d.total, 3);       // P1,P2,P3（P4 はキャンセル）
  assert.strictEqual(d.assigned, 2);    // P2,P3
  assert.strictEqual(d.unassigned, 1);  // P1
});

test('並び：キャンセルは最後、ほかは エリア→順番→物件名', function () {
  var d = C.buildDayRows_(sampleByDate(), '2026-12-29');
  var order = d.rows.map(function (r) { return r.propertyName; });
  assert.deepStrictEqual(order, ['P1', 'P2', 'P3', 'P4']); // 北1,北2,南1,（キャンセル）
  assert.strictEqual(d.rows[3].cancelled, true);
});

test('行のフラグ：未割当・同日イン・キャンセルを正しく立てる', function () {
  var d = C.buildDayRows_(sampleByDate(), '2026-12-29');
  var p1 = d.rows[0], p3 = d.rows[2], p4 = d.rows[3];
  assert.strictEqual(p1.unassigned, true);
  assert.strictEqual(p1.staff, '');
  assert.strictEqual(d.rows[1].unassigned, false); // P2 は担当あり
  assert.strictEqual(p3.sameDayIn, true);
  assert.strictEqual(p4.cancelled, true);
  assert.strictEqual(p4.unassigned, false);         // キャンセルは未割当扱いにしない
});

test('空白・前後スペースの担当は未割当とみなす', function () {
  var d = C.buildDayRows_({ '2026-12-29': { items: [{ propertyName: 'P1', staff: '  ' }] } }, '2026-12-29');
  assert.strictEqual(d.rows[0].unassigned, true);
  assert.strictEqual(d.rows[0].staff, '');
  assert.strictEqual(d.unassigned, 1);
});

test('その日が無い・空入力でも落ちない', function () {
  var empty = C.buildDayRows_(sampleByDate(), '2026-12-30');
  assert.deepStrictEqual(empty.rows, []);
  assert.strictEqual(empty.total, 0);
  var n = C.buildDayRows_(null, '2026-12-29');
  assert.deepStrictEqual(n.rows, []);
  assert.strictEqual(n.total, 0);
  assert.strictEqual(n.assigned, 0);
  assert.strictEqual(n.unassigned, 0);
});

test('注記：表示専用。割り当て・確定は管理ボードで行う（アサインタブではない）', function () {
  assert.strictEqual(C.DAY_VIEW_NOTE, '表示専用。担当の割り当て・確定は管理ボードで行います。');
  assert.ok(/管理ボード/.test(C.DAY_VIEW_NOTE));
  assert.ok(!/アサインタブ/.test(C.DAY_VIEW_NOTE));
});

console.log('\n' + passed + ' checks passed');
console.log('OK: test-schedule-day すべてのチェックが通りました');
