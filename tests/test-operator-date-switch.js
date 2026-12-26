'use strict';

/**
 * operator.html の「日付の切り替え（今日／明日）」のテスト（ブランチ feat/operator-date-switch）。
 * 正本：cleaninghub docs/plans/2026-12-10-e2e-rollout-plan.md 切れ目B。
 * 対象：
 *  - addDaysIso_ : yyyy-MM-dd に n 日足す（月またぎ・不正入力）
 *  - isTomorrow_ : viewDate が today の翌日か
 *  - 配線（ソース確認）：API に渡す日付がすべて S.viewDate を見ている（S.today は boot だけ）
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('operator.html'), 'utf8');
const htmlBoard = html + '\n/*--- operator-board.js（②は共通モジュールへ移設・段階3）---*/\n' + fs.readFileSync(require('./_webroot').webPath('operator-board.js'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', 'OperatorBoard', m[1])(mod, require('./_webroot').webRequire('operator-board.js'));
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\naddDaysIso_（日付の足し算）');
test('翌日・同日', function () {
  assert.strictEqual(A.addDaysIso_('2026-12-10', 1), '2026-12-11');
  assert.strictEqual(A.addDaysIso_('2026-12-10', 0), '2026-12-10');
});
test('月またぎ・年またぎ', function () {
  assert.strictEqual(A.addDaysIso_('2026-11-30', 1), '2026-12-01');
  assert.strictEqual(A.addDaysIso_('2026-12-31', 1), '2027-01-01');
});
test('不正な入力はそのまま返す', function () {
  assert.strictEqual(A.addDaysIso_('', 1), '');
  assert.strictEqual(A.addDaysIso_('2026/12/10', 1), '2026/12/10');
  assert.strictEqual(A.addDaysIso_(null, 1), '');
});

console.log('\nisTomorrow_（明日を見ているか）');
test('翌日なら true、今日や他日は false', function () {
  assert.strictEqual(A.isTomorrow_('2026-12-11', '2026-12-10'), true);
  assert.strictEqual(A.isTomorrow_('2026-12-10', '2026-12-10'), false);
  assert.strictEqual(A.isTomorrow_('2026-12-12', '2026-12-10'), false);
  assert.strictEqual(A.isTomorrow_('', '2026-12-10'), false);
});

console.log('\n配線：API に渡す日付はすべて S.viewDate');
test('読み書き API は S.viewDate を渡す（S.today ではない）', function () {
  ['getBoard(S.viewDate)', 'getCandidates(S.viewDate)', 'getPropertyGeo(S.viewDate)',
   'getTimelineInit(S.viewDate', 'saveOperatorBatch(S.viewDate', 'getAddCandidates(S.viewDate',
   'saveAssignments(S.viewDate', 'getLegReorderCandidates(S.viewDate', 'saveTransportLeg(S.viewDate',
   'saveTaskLink(S.viewDate', 'orderLinenTask(S.viewDate', 'completeLinenTask(S.viewDate'
  ].forEach(function (needle) {
    assert.ok(htmlBoard.indexOf(needle) >= 0, '見つからない：' + needle);
  });
});
test('API 呼び出しに S.today を使っていない（S.today は boot の初期化だけ）', function () {
  assert.ok(html.indexOf('S.today = todayIso()') >= 0, 'boot で S.today を今日に');
  assert.ok(html.indexOf('S.viewDate = S.today') >= 0, 'boot で viewDate を today に初期化');
  // 旧来の「API 呼び出しに S.today」が残っていないこと（S.today は boot と日付計算 addDaysIso_ だけ）。
  ['getBoard(S.today)', 'getCandidates(S.today)', 'getPropertyGeo(S.today)', 'getTimelineInit(S.today',
   'saveOperatorBatch(S.today', 'getAddCandidates(S.today', 'saveAssignments(S.today',
   'getLegReorderCandidates(S.today', 'saveTransportLeg(S.today'
  ].forEach(function (needle) {
    assert.ok(html.indexOf(needle) < 0, 'API 呼び出しに S.today が残っている：' + needle);
  });
});
test('日付切り替え・明日の準備バッジ・未反映確認の実装がある', function () {
  assert.ok(/function switchDate_/.test(html), 'switchDate_ がある');
  assert.ok(/function renderDateSwitch_/.test(html), 'renderDateSwitch_ がある');
  assert.ok(/function hasUnreflected_/.test(html), 'hasUnreflected_ がある');
  assert.ok(html.indexOf('破棄して日付を切り替えますか') >= 0, '未反映の破棄確認がある');
  assert.ok(html.indexOf('id="prep-badge"') >= 0, '明日の準備バッジがある');
});

console.log('\n' + passed + ' 件 OK（operator 日付の切り替え）');
