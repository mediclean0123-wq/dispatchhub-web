'use strict';

/**
 * pc-cleaning-results.js（清掃実績タブ・フェーズ1・表示専用）の純関数テスト。
 * 計画：本体リポジトリ cleaninghub の docs/plans/2026-12-27-cleaning-data.md。
 * データはすべて架空の仮名（P1〜P2・A/B・①②）。実在の物件名・担当者名は使わない。
 */

const assert = require('assert');
const C = require('./_webroot').webRequire('pc-cleaning-results.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\npc-cleaning-results — 純関数');

test('recountTotals_：システム備品と現地立替（expenses）を別々に数える', function () {
  var t = C.recountTotals_([
    { cases: [], cleaners: [], supplies: [{ amount: 100 }], expenses: [{ amount: 300 }, { amount: 200 }], additional: [] }
  ]);
  assert.strictEqual(t.supplyAmount, 100);
  assert.strictEqual(t.supplyCount, 1);
  assert.strictEqual(t.expenseCount, 2);
  assert.strictEqual(t.expenseAmount, 500);
});

test('addDay_：日の加算（月・年またぎ／うるう）', function () {
  assert.strictEqual(C.addDay_('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(C.addDay_('2026-12-01', -1), '2026-11-30');
  assert.strictEqual(C.addDay_('2024-03-01', -1), '2024-02-29');
  assert.strictEqual(C.addDay_('2026-12-28', 0), '2026-12-28');
});

test('monthOf_：yyyy-MM 部分を返す', function () {
  assert.strictEqual(C.monthOf_('2026-12-05'), '2026-12');
  assert.strictEqual(C.monthOf_('2027-01-01'), '2027-01');
});

test('expenseErrorText_：読めない理由ごとに文言を返す', function () {
  assert.ok(C.expenseErrorText_('prop_missing').indexOf('ID') >= 0);
  assert.ok(C.expenseErrorText_('tab_not_found').length > 0);
  assert.ok(C.expenseErrorText_('unknown').length > 0);
});

test('addMonth_：前月・翌月（年またぎ）', function () {
  assert.strictEqual(C.addMonth_('2026-12', 1), '2027-01');
  assert.strictEqual(C.addMonth_('2026-01', -1), '2025-12');
  assert.strictEqual(C.addMonth_('2026-06', 0), '2026-06');
});

test('dayLabel_：M/D(曜) と曜日添字', function () {
  var l = C.dayLabel_('2026-12-01'); // 火曜
  assert.strictEqual(l.text, '12/1(火)');
  assert.strictEqual(l.wdIdx, 2);
  assert.strictEqual(C.dayLabel_('2026-12-06').wdIdx, 0); // 日
  assert.strictEqual(C.dayLabel_('2026-12-05').wdIdx, 6); // 土
});

test('yen_：金額表記・null/非数は —', function () {
  assert.strictEqual(C.yen_(5000), '¥5,000');
  assert.strictEqual(C.yen_(0), '¥0');
  assert.strictEqual(C.yen_(null), '—');
  assert.strictEqual(C.yen_(undefined), '—');
});

test('caseStatusLabel_：完了/予定/特殊状態', function () {
  assert.strictEqual(C.caseStatusLabel_({ done: true, status: 'DONE' }), '完了');
  assert.strictEqual(C.caseStatusLabel_({ done: false, status: 'TODO' }), '予定');
  assert.strictEqual(C.caseStatusLabel_({ done: false, status: '' }), '予定');
  assert.strictEqual(C.caseStatusLabel_({ done: false, status: 'PROBLEM' }), 'PROBLEM');
});

function sampleDays() {
  return [
    {
      date: '2026-12-01',
      cases: [{ propertyName: 'P1', staff: 'A', done: true }, { propertyName: 'P2', staff: 'B', done: false }],
      cleaners: [{ name: 'A', doneCount: 1, totalCount: 1, worked: true }, { name: 'B', doneCount: 0, totalCount: 1, worked: false }],
      supplies: [{ propName: 'P1', item: 'タオル', qty: 3, amount: 300 }],
      additional: []
    },
    {
      date: '2026-12-10',
      cases: [{ propertyName: 'P1', staff: 'A', done: false }],
      cleaners: [{ name: 'A', doneCount: 0, totalCount: 1, worked: false }],
      supplies: [],
      additional: [{ propName: 'P1', item: '鍵交換', qty: 1, amount: 5000 }]
    }
  ];
}

test('recountTotals_：日次から月合計を数え直す（清掃員は重複排除）', function () {
  var t = C.recountTotals_(sampleDays());
  assert.strictEqual(t.caseCount, 3);
  assert.strictEqual(t.doneCount, 1);
  assert.strictEqual(t.cleanerCount, 2);   // A・B（2日に出てくる A は1人）
  assert.strictEqual(t.supplyCount, 1);
  assert.strictEqual(t.supplyAmount, 300);
  assert.strictEqual(t.additionalCount, 1);
  assert.strictEqual(t.additionalAmount, 5000);
});

test('recountTotals_：空でも落ちない', function () {
  var t = C.recountTotals_([]);
  assert.strictEqual(t.caseCount, 0);
  assert.strictEqual(t.cleanerCount, 0);
  assert.strictEqual(t.additionalAmount, 0);
});

console.log('  (' + passed + ' tests passed)');
