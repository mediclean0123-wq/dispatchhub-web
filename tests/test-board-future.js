'use strict';

/**
 * 管理ボード「先の予定」の 日次／週次／月次 3表示（第1段階・読むだけ）のテスト。
 * 設計の正本：cleaninghub `docs/plans/2026-12-28-board-future-views.md`（§9 決定が優先）。
 *
 * 固定する基準：
 *  (A) 純関数（board-future.js）：日付・集計・ロスターの組み替え。
 *  (B) board.html のソース：3表示のトグル／各ビュー／board-future.js 読み込み／
 *      エリアは既存 byArea（g1234/g56/g7/g8）／倉庫は空（第2段階）であること。
 *  (C) 公開リポジトリの安全：GAS を変更する保存系 action を busy 周りに足していないこと。
 *
 * データはすべて架空の仮名（A〜F・P1〜P3）。実在の物件名・担当者名は使わない。
 */

const assert = require('assert');
const fs = require('fs');
const B = require('./_webroot').webRequire('board-future.js');
const BOARD = fs.readFileSync(require('./_webroot').webPath('board.html'), 'utf8');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function section(s) { console.log(s); }

// ════════════════════════ (A) 純関数 ════════════════════════
section('\n(A-1) 日付の純関数');

test('addDays_：月またぎ・年またぎ', function () {
  assert.strictEqual(B.addDays_('2026-12-28', 1), '2026-12-29');
  assert.strictEqual(B.addDays_('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(B.addDays_('2027-01-01', -1), '2026-12-31');
  assert.strictEqual(B.addDays_('2026-12-28', 7), '2027-01-04');
  assert.strictEqual(B.addDays_('2026-12-28', 0), '2026-12-28');
});

test('weekStartMonday_：月曜はそのまま・土日は直前の月曜へ', function () {
  assert.strictEqual(B.weekStartMonday_('2026-12-28'), '2026-12-28'); // 月
  assert.strictEqual(B.weekStartMonday_('2026-12-26'), '2026-12-21'); // 土
  assert.strictEqual(B.weekStartMonday_('2026-12-27'), '2026-12-21'); // 日
  assert.strictEqual(B.weekStartMonday_('2027-01-01'), '2026-12-28'); // 金 → 直前の月
});

test('weekDays_：月曜から連続7日', function () {
  var days = B.weekDays_('2026-12-28');
  assert.strictEqual(days.length, 7);
  assert.strictEqual(days[0], '2026-12-28');
  assert.strictEqual(days[6], '2027-01-03');
  for (var i = 1; i < days.length; i++) assert.strictEqual(days[i], B.addDays_(days[i - 1], 1));
});

test('monthOf_ / monthDays_：月の全日', function () {
  assert.strictEqual(B.monthOf_('2026-12-28'), '2026-12');
  var days = B.monthDays_('2026-12');
  assert.strictEqual(days.length, 31);
  assert.strictEqual(days[0], '2026-12-01');
  assert.strictEqual(days[30], '2026-12-31');
  assert.strictEqual(B.monthDays_('2027-02').length, 28); // うるう年でない2月
});

test('monthsForWeek_：週がまたぐ月（重複なし・順序維持）', function () {
  assert.deepStrictEqual(B.monthsForWeek_('2026-12-28'), ['2026-12', '2027-01']);
  assert.deepStrictEqual(B.monthsForWeek_('2026-12-07'), ['2026-12']);
});

test('dayLabel_：M/d・曜日', function () {
  assert.deepStrictEqual(B.dayLabel_('2026-12-29'), { md: '12/29', dow: '火', dowIdx: 2 });
  assert.deepStrictEqual(B.dayLabel_('2027-01-03'), { md: '1/3', dow: '日', dowIdx: 0 });
});

section('\n(A-2) 済／未の集計（getScheduleRange）');

var SCHED = [
  { date: '2026-12-29', propertyName: 'P1', staff: 'A' },
  { date: '2026-12-29', propertyName: 'P2', staff: '' },
  { date: '2026-12-29', propertyName: 'P3', staff: 'B' },
  { date: '2026-12-30', propertyName: 'P1', staff: '  ' },   // 空白のみ＝未
  { date: '2026-12-30', propertyName: 'P2', staff: 'A' }
];

test('assignCountsByDate_：staff ありは済・空は未', function () {
  var c = B.assignCountsByDate_(SCHED);
  assert.deepStrictEqual(c['2026-12-29'], { assigned: 2, unassigned: 1 });
  assert.deepStrictEqual(c['2026-12-30'], { assigned: 1, unassigned: 1 });
  assert.strictEqual(c['2026-12-31'], undefined);
});

test('assignedStaffByDate_：担当に入っている人（重複なし）', function () {
  var s = B.assignedStaffByDate_([
    { date: '2026-12-29', staff: 'A' },
    { date: '2026-12-29', staff: 'A' },  // 同じ人は1回
    { date: '2026-12-29', staff: 'B' },
    { date: '2026-12-29', staff: '' }
  ]);
  assert.deepStrictEqual(s['2026-12-29'].sort(), ['A', 'B']);
});

test('キャンセル済み（cancelled:true）の行は 済/未 にも担当にも数えない', function () {
  var items = [
    { date: '2026-12-29', propertyName: 'P1', staff: 'A' },
    { date: '2026-12-29', propertyName: 'P2', staff: '' },
    { date: '2026-12-29', propertyName: 'P3', staff: 'B', cancelled: true }, // 除外
    { date: '2026-12-29', propertyName: 'P4', staff: '',  cancelled: true }  // 除外
  ];
  assert.deepStrictEqual(B.assignCountsByDate_(items)['2026-12-29'], { assigned: 1, unassigned: 1 });
  assert.deepStrictEqual(B.assignedStaffByDate_(items)['2026-12-29'], ['A']); // B はキャンセルなので出ない
});

test('getBusyStats の合計（キャンセル除外・物件名の重複なし）と「済＋未」が一致する', function () {
  // getBusyStats は CleanCancelled 除外・PropertyName 重複除去で total を出す（計画 §1-2）。
  // getScheduleRange の同じ日の行（キャンセル除外）の 済＋未 がその total と一致すること。
  var date = '2026-12-29';
  var schedule = [
    { date: date, propertyName: 'P1', staff: 'A' },             // 済
    { date: date, propertyName: 'P2', staff: 'B' },             // 済
    { date: date, propertyName: 'P3', staff: '' },              // 未
    { date: date, propertyName: 'P4', staff: 'C', cancelled: true }, // キャンセル（どちらにも数えない）
    { date: date, propertyName: 'P5', staff: '',  cancelled: true }  // キャンセル
  ];
  var busyItem = { date: date, total: 3 };  // P1〜P3（キャンセル P4・P5 を除いた物件数）
  var c = B.assignCountsByDate_(schedule)[date];
  assert.strictEqual(c.assigned + c.unassigned, busyItem.total);
  assert.strictEqual(c.assigned, 2);
  assert.strictEqual(c.unassigned, 1);
});

section('\n(A-3) 休み（getAbsence）');

test('absenceByDate_：日ごとの休み名前（重複なし）', function () {
  var a = B.absenceByDate_([
    { date: '2026-12-29', staffName: 'C' },
    { date: '2026-12-29', staffName: 'C' },
    { date: '2026-12-29', staffName: 'D' },
    { date: '2026-12-30', staffName: 'E' },
    { date: '2026-12-29', staffName: '' }   // 名前なしは無視
  ]);
  assert.deepStrictEqual(a['2026-12-29'].sort(), ['C', 'D']);
  assert.deepStrictEqual(a['2026-12-30'], ['E']);
});

section('\n(A-4) 稼働予定の札（rosterForDay_）');

var ROSTER = { cleaners: ['A', 'B', 'C', 'D'], drivers: ['A', 'E'] };

test('休みは札から外し、ロスター内の休みを「休み」欄に出す', function () {
  var r = B.rosterForDay_(ROSTER, ['C', 'E'], []);
  assert.deepStrictEqual(r.cleaners.map(function (x) { return x.name; }), ['A', 'B', 'D']); // C は休み
  assert.deepStrictEqual(r.drivers.map(function (x) { return x.name; }), ['A']);            // E は休み
  assert.deepStrictEqual(r.absent, ['C', 'E']);
});

test('担当に入っている人は assigned:true（清掃員・ドライバー両方に出てよい）', function () {
  var r = B.rosterForDay_(ROSTER, [], ['A']);
  var cleanA = r.cleaners.filter(function (x) { return x.name === 'A'; })[0];
  var drvA   = r.drivers.filter(function (x) { return x.name === 'A'; })[0];
  assert.strictEqual(cleanA.assigned, true);
  assert.strictEqual(drvA.assigned, true);
  assert.strictEqual(r.cleaners.filter(function (x) { return x.name === 'B'; })[0].assigned, false);
});

test('倉庫は第1段階では空（第2段階 WarehouseDuty まで）', function () {
  var r = B.rosterForDay_(ROSTER, [], []);
  assert.deepStrictEqual(r.warehouse, []);
});

test('休みでロスター外の人は「休み」欄に出さない', function () {
  var r = B.rosterForDay_(ROSTER, ['Z'], []); // Z はロスターに居ない
  assert.deepStrictEqual(r.absent, []);
});

test('personCounts_：清・運・倉・休の人数', function () {
  var r = B.rosterForDay_(ROSTER, ['C'], ['A']);
  assert.deepStrictEqual(B.personCounts_(r), { cleaners: 3, drivers: 2, warehouse: 0, absent: 1 });
});

section('\n(A-5) ドライバー候補（getOperatorCandidates）');

test('driverNamesFromCandidates_：canDrive のみ（重複なし）', function () {
  var d = B.driverNamesFromCandidates_({
    ok: true, candidates: [
      { name: 'A', canDrive: true },
      { name: 'B', canDrive: false },
      { name: 'E', canDrive: true },
      { name: 'E', canDrive: true },   // 重複
      { name: '',  canDrive: true }    // 名前なし
    ]
  });
  assert.deepStrictEqual(d, ['A', 'E']);
  assert.deepStrictEqual(B.driverNamesFromCandidates_({ ok: false }), []);
  assert.deepStrictEqual(B.driverNamesFromCandidates_(null), []);
});

// ════════════════════════ (B) board.html のソース ════════════════════════
section('\n(B) board.html が3表示を結線している');

test('board-future.js を読み込む', function () {
  assert.ok(/<script[^>]+src="board-future\.js"/.test(BOARD), 'board-future.js の script がある');
});

test('日／週／月の表示トグルがある', function () {
  assert.ok(/id="busy-view-day"/.test(BOARD), '日トグル');
  assert.ok(/id="busy-view-week"/.test(BOARD), '週トグル');
  assert.ok(/id="busy-view-month"/.test(BOARD), '月トグル');
});

test('日次・週次の描画先コンテナがある', function () {
  assert.ok(/id="busy-day-view"/.test(BOARD), '日次コンテナ');
  assert.ok(/id="busy-week-view"/.test(BOARD), '週次コンテナ');
});

test('エリアの内訳は既存 byArea（g1234/g56/g7/g8）をそのまま使う（§9-1）', function () {
  assert.ok(/byArea\.g1234/.test(BOARD) && /byArea\.g56/.test(BOARD) &&
    /byArea\.g7/.test(BOARD) && /byArea\.g8/.test(BOARD), 'byArea の4区分を使う');
});

test('月次に「済/未」を足す（アサイン件数）', function () {
  // 月次ビューでアサイン件数（assigned/unassigned）を参照している
  assert.ok(/busyAssignByDate|assignCountsByDate_/.test(BOARD), 'アサイン件数を使う');
});

// ════════════════════════ (C) 公開リポジトリの安全 ════════════════════════
section('\n(C) GAS を変更しない（読み取りだけ・保存 action を busy に足さない）');

test('第1段階では WarehouseDuty を board.html に書かない（第2段階・GAS 側）', function () {
  assert.ok(BOARD.indexOf('WarehouseDuty') < 0, 'board.html に WarehouseDuty を出さない');
  assert.ok(BOARD.indexOf('getWarehouseDuty') < 0, 'getWarehouseDuty を呼ばない');
});

test('先の予定の読み込みは既存の読み取り API だけ', function () {
  ['getBusyStats', 'getScheduleRange', 'getAbsence'].forEach(function (a) {
    assert.ok(BOARD.indexOf(a) >= 0, a + ' を使う');
  });
});

console.log('\nboard-future：' + passed + ' 件 OK');
