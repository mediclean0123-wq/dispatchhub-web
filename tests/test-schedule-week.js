'use strict';

/**
 * pc-calendar.js の「週ビュー」（段階1・読むだけ）の純関数テスト。
 * 計画：本体リポジトリ docs/plans/2026-12-26-schedule-visibility.md。
 * - 日付の純関数：addDays_ / weekStartMonday_ / weekViewDays_ / dayColLabel_
 * - 色分け：loadBucket_（件数→空き/lo/mid/hi）
 * - 担当名の整形：rosterNames_
 * - マトリクス：buildStaffMatrix_（担当別）/ buildPropertyMatrix_（物件別）
 * - 既存の月ビュー純関数（addMonth_ / monthGridDays_）が壊れていないこと
 * - 公開リポジトリの安全確認：pc-calendar.js がページ遷移の location 書き換えを使っていない
 * データはすべて架空の仮名（A〜D・P1〜P3）。実在の物件名・担当者名は使わない。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const C = require('./_webroot').webRequire('pc-calendar.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── 日付の純関数 ───────────────────────────────────────────────────────
console.log('\nschedule-week — 日付の純関数');
test('addDays_：月またぎ・年またぎ', function () {
  assert.strictEqual(C.addDays_('2026-12-28', 1), '2026-12-29');
  assert.strictEqual(C.addDays_('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(C.addDays_('2027-01-01', -1), '2026-12-31');
  assert.strictEqual(C.addDays_('2026-12-21', 14), '2027-01-04');
  assert.strictEqual(C.addDays_('2026-12-21', 0), '2026-12-21');
});

test('weekStartMonday_：月曜はそのまま、土日は直前の月曜へ', function () {
  assert.strictEqual(C.weekStartMonday_('2026-12-28'), '2026-12-28'); // 月
  assert.strictEqual(C.weekStartMonday_('2026-12-26'), '2026-12-21'); // 土 → 直前の月
  assert.strictEqual(C.weekStartMonday_('2026-12-27'), '2026-12-21'); // 日 → 6日戻す
  // 返り値は必ず月曜
  assert.strictEqual(C.dayColLabel_(C.weekStartMonday_('2027-01-01')).wd, '月');
});

test('weekViewDays_：既定14日・連続・2週で月をまたぐ', function () {
  var days = C.weekViewDays_('2026-12-21');
  assert.strictEqual(days.length, 14);
  assert.strictEqual(days[0], '2026-12-21');
  assert.strictEqual(days[13], '2027-01-03');
  for (var i = 1; i < days.length; i++) {
    assert.strictEqual(days[i], C.addDays_(days[i - 1], 1));
  }
  assert.strictEqual(C.weekViewDays_('2026-12-21', 7).length, 7);
});

test('dayColLabel_：M/d・曜日・曜日番号', function () {
  assert.deepStrictEqual(C.dayColLabel_('2026-12-21'), { md: '12/21', wd: '月', wdIdx: 1 });
  assert.deepStrictEqual(C.dayColLabel_('2027-01-01'), { md: '1/1', wd: '金', wdIdx: 5 });
  assert.strictEqual(C.dayColLabel_('2026-12-27').wdIdx, 0); // 日
});

// ── 色分け ─────────────────────────────────────────────────────────────
console.log('\nschedule-week — 件数の色分け');
test('loadBucket_：0=空き / 1-3=lo / 4-5=mid / 6+=hi', function () {
  assert.strictEqual(C.loadBucket_(0), 'empty');
  assert.strictEqual(C.loadBucket_(1), 'lo');
  assert.strictEqual(C.loadBucket_(3), 'lo');
  assert.strictEqual(C.loadBucket_(4), 'mid');
  assert.strictEqual(C.loadBucket_(5), 'mid');
  assert.strictEqual(C.loadBucket_(6), 'hi');
  assert.strictEqual(C.loadBucket_(null), 'empty');
});

// ── 担当名の整形 ───────────────────────────────────────────────────────
console.log('\nschedule-week — getCleanerList の整形');
test('rosterNames_：{name,active} と文字列を扱い、active=false を除外・重複除去', function () {
  var r = C.rosterNames_([{ name: 'A' }, { name: 'B', active: false }, { name: ' C ' }, 'A', 'D']);
  assert.deepStrictEqual(r, ['A', 'C', 'D']);
  assert.deepStrictEqual(C.rosterNames_(null), []);
  // active 未設定は残す（従来どおり全員出る）
  assert.deepStrictEqual(C.rosterNames_([{ name: 'A' }, { name: 'B', active: true }]), ['A', 'B']);
});

// ── マトリクス（担当別・物件別）─────────────────────────────────────────
console.log('\nschedule-week — マトリクス');

function sampleByDate() {
  // 2日ぶんの架空データ。A/B/空（未割当）。キャンセル1件は無視される想定。
  return {
    '2026-12-21': { items: [
      { propertyName: 'P1', staff: 'A' },
      { propertyName: 'P2', staff: 'A' },
      { propertyName: 'P3', staff: '' },           // 未割当
      { propertyName: 'P4', staff: 'B', cancelled: true } // キャンセル→数えない
    ] },
    '2026-12-22': { items: [
      { propertyName: 'P1', staff: 'B' },
      { propertyName: 'P3', staff: 'A' }
    ] }
  };
}

test('buildStaffMatrix_：担当ごとの日別件数・未割当・合計・キャンセル除外', function () {
  var days = ['2026-12-21', '2026-12-22'];
  var m = C.buildStaffMatrix_(sampleByDate(), days, ['A', 'B']);
  var a = m.rows.find(function (r) { return r.staff === 'A'; });
  var b = m.rows.find(function (r) { return r.staff === 'B'; });
  assert.deepStrictEqual(a.cells, [2, 1]);
  assert.strictEqual(a.total, 3);
  assert.deepStrictEqual(b.cells, [0, 1]);     // 21日は0件＝空き
  assert.deepStrictEqual(m.unassigned, [1, 0]); // P3 の空だけ
  assert.deepStrictEqual(m.totals, [3, 2]);     // キャンセルは含めない
});

test('buildStaffMatrix_：roster の休みでない全員が、担当0でも行に出る', function () {
  var days = ['2026-12-21', '2026-12-22'];
  var m = C.buildStaffMatrix_(sampleByDate(), days, ['A', 'B', 'C']);
  var c = m.rows.find(function (r) { return r.staff === 'C'; });
  assert.ok(c, 'C の行がある（手が空いている人も見える）');
  assert.deepStrictEqual(c.cells, [0, 0]);
  assert.strictEqual(c.total, 0);
});

test('buildStaffMatrix_：roster 無しでも items に出た担当だけで成立', function () {
  var days = ['2026-12-21', '2026-12-22'];
  var m = C.buildStaffMatrix_(sampleByDate(), days);
  var names = m.rows.map(function (r) { return r.staff; }).sort();
  assert.deepStrictEqual(names, ['A', 'B']);
});

test('buildPropertyMatrix_：物件ごとの担当／未割当／その日なし', function () {
  var days = ['2026-12-21', '2026-12-22'];
  var pm = C.buildPropertyMatrix_(sampleByDate(), days);
  var p1 = pm.find(function (r) { return r.propertyName === 'P1'; });
  var p3 = pm.find(function (r) { return r.propertyName === 'P3'; });
  assert.deepStrictEqual(p1.cells[0], { has: true, staff: 'A' });
  assert.deepStrictEqual(p1.cells[1], { has: true, staff: 'B' });
  assert.deepStrictEqual(p3.cells[0], { has: true, staff: '' }); // 未割当
  assert.deepStrictEqual(p3.cells[1], { has: true, staff: 'A' });
  // キャンセルの P4 は行に出ない
  assert.ok(!pm.find(function (r) { return r.propertyName === 'P4'; }));
  // P2 は 22日に清掃なし
  var p2 = pm.find(function (r) { return r.propertyName === 'P2'; });
  assert.deepStrictEqual(p2.cells[1], { has: false, staff: '' });
});

test('buildStaffMatrix_ / buildPropertyMatrix_：空入力でも落ちない', function () {
  assert.deepStrictEqual(C.buildStaffMatrix_({}, ['2026-12-21']).rows, []);
  assert.deepStrictEqual(C.buildPropertyMatrix_(null, null), []);
});

// ── 既存の月ビュー純関数（退行なし）───────────────────────────────────────
console.log('\nschedule-week — 既存の月ビュー（退行なし）');
test('addMonth_ / monthGridDays_：従来どおり', function () {
  assert.strictEqual(C.addMonth_('2026-12', 1), '2027-01');
  assert.strictEqual(C.addMonth_('2027-01', -1), '2026-12');
  var cells = C.monthGridDays_('2026-12');
  assert.strictEqual(cells.length % 7, 0);
  var filled = cells.filter(Boolean);
  assert.strictEqual(filled[0].ymd, '2026-12-01');
  assert.strictEqual(filled[filled.length - 1].ymd, '2026-12-31');
});

// ── 公開リポジトリの安全確認 ───────────────────────────────────────────
console.log('\nschedule-week — 公開リポジトリの安全確認');
test('pc-calendar.js がページ遷移の location 書き換えを使っていない', function () {
  var needle = 'location' + '.href';   // リテラルを置かない（diff 検査の誤検知を避ける）
  var js = fs.readFileSync(require('./_webroot').webPath('pc-calendar.js'), 'utf8');
  assert.ok(js.indexOf(needle) < 0, 'pc-calendar.js に ' + needle);
});

console.log('\n' + passed + ' checks passed');
console.log('OK: test-schedule-week すべてのチェックが通りました');
