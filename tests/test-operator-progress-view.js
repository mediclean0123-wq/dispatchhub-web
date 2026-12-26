'use strict';

/**
 * operator.html の「清掃員の進捗表示」（ブランチ feat/operator-progress-view）。
 * 正本：dispatchhub docs/reports/2026-12-10-operator-board-progress.md（getOperatorBoard.progress）。
 * progress は 物件名→{status,startedAt,finishedAt,updatedAt}。status は TODO/ARRIVED/DOING/ALMOST/DONE。
 * 対象：
 *  - fmtHm_         : ISO→HH:mm（空・不正は ''）
 *  - progressBadge_ : 状態→バッジ（開始／残り20分／完了／到着。TODO・無しはバッジ無し）
 *  - boardFromReal_ : progress を素通し（無い日は空オブジェクト）
 *  - 配線（ソース確認）：清掃員の行で board.progress[物件名] を引いてバッジを出す／電車表示は残っていない
 *  公開リポジトリのため、物件名などは架空ラベル（A01 等）のみ。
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

console.log('\nfmtHm_（ISO→HH:mm）');
test('ISO から HH:mm を取り出す', function () {
  assert.strictEqual(A.fmtHm_('2026-12-10T09:05:00'), '09:05');
  assert.strictEqual(A.fmtHm_('2026-12-10T18:30:00'), '18:30');
});
test('空・不正は空文字', function () {
  assert.strictEqual(A.fmtHm_(''), '');
  assert.strictEqual(A.fmtHm_(null), '');
  assert.strictEqual(A.fmtHm_('not-a-date'), '');
});

console.log('\nprogressBadge_（進捗バッジ）');
test('DONE＝完了＋完了時刻', function () {
  assert.deepStrictEqual(A.progressBadge_({ status: 'DONE', startedAt: '2026-12-10T08:30:00', finishedAt: '2026-12-10T09:10:00' }),
    { cls: 'done', label: '完了', at: '09:10' });
});
test('DOING＝開始＋開始時刻', function () {
  assert.deepStrictEqual(A.progressBadge_({ status: 'DOING', startedAt: '2026-12-10T09:20:00', finishedAt: '' }),
    { cls: 'doing', label: '開始', at: '09:20' });
});
test('ALMOST＝残り20分（開始時刻を添える）', function () {
  assert.deepStrictEqual(A.progressBadge_({ status: 'ALMOST', startedAt: '2026-12-10T09:40:00', finishedAt: '' }),
    { cls: 'almost', label: '残り20分', at: '09:40' });
});
test('ARRIVED＝到着（時刻なし）', function () {
  assert.deepStrictEqual(A.progressBadge_({ status: 'ARRIVED', startedAt: '', finishedAt: '' }),
    { cls: 'arrived', label: '到着', at: '' });
});
test('TODO・空・null はバッジ無し（null）', function () {
  assert.strictEqual(A.progressBadge_({ status: 'TODO' }), null);
  assert.strictEqual(A.progressBadge_({ status: '' }), null);
  assert.strictEqual(A.progressBadge_(null), null);
  assert.strictEqual(A.progressBadge_(undefined), null);
});

console.log('\nboardFromReal_（progress の素通し）');
test('progress を素通しで持つ（物件名で引ける）', function () {
  const prog = { A01: { status: 'DOING', startedAt: '2026-12-10T09:00:00', finishedAt: '', updatedAt: '2026-12-10T09:00:00' } };
  const b = A.boardFromReal_({ progress: prog }, { driverCandidates: [], helperCandidates: [], operatorCandidates: [] });
  assert.deepStrictEqual(b.progress.A01, prog.A01);
});
test('progress が無い日は空オブジェクト（落ちない）', function () {
  const b = A.boardFromReal_({}, { driverCandidates: [], helperCandidates: [], operatorCandidates: [] });
  assert.deepStrictEqual(b.progress, {});
});

console.log('\n配線（ソース確認）');
test('清掃員の行で board.progress[物件名] を引いてバッジを出す', function () {
  assert.ok(htmlBoard.indexOf('progressBadge_((b.progress || {})[a.propertyName])') >= 0, '清掃員カードで進捗を引いている');
  assert.ok(/progress:\s*\(real\.progress/.test(htmlBoard), 'boardFromReal_ が progress を乗せる');
});
test('電車の表示（バッジ・文言）は残っていない（2026-12-10 廃止）', function () {
  ['電車', '🚆', 'train-badge', 'outOfArea'].forEach(function (needle) {
    assert.ok(html.indexOf(needle) < 0, '電車の名残が残っている：' + needle);
  });
});

console.log('\n' + passed + ' 件 OK（operator 清掃員の進捗表示）');
