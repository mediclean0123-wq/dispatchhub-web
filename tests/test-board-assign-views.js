'use strict';

/**
 * 管理ボードの「アサイン」「今日の進捗確認」両タブで、スタッフ別／エリア別の見た目を
 * そろえた（2026-12-28 の決定）ことを固定するテスト。計画：cleaninghub
 * docs/plans/2026-12-28-board-assign-tab.md。
 *
 *  - スタッフ別は進捗確認の形（番号つき・残り件数・完了数）。アサインのスタッフ別見出しも
 *    進捗の prog-section-header（残りX件（完了 d/t））にそろえる。
 *  - エリア別は準備（アサイン）の形（担当を▼で選べる）。進捗確認でも担当を▼で変えられる
 *    （完成形 §6 #6「担当の変更は準備タブに集約」を置き換え）。保存は changeProgressStaff
 *    → saveAssignments（knownUpdatedAt で衝突検知）。
 *
 * board.html のソースに対する確認。実機（LINE 内）の見た目・保存・認可は黒木が確認する。
 */

const assert = require('assert');
const fs = require('fs');

const BOARD = fs.readFileSync(require('./_webroot').webPath('board.html'), 'utf8');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function section(s) { console.log(s); }
function body(fnName) {
  const s = BOARD.indexOf('function ' + fnName);
  assert.ok(s >= 0, fnName + ' が定義されている');
  // 次の「4スペース字下げの名前つき関数定義」までを本体とみなす（インラインの function(a,b) では切れない）。
  const e = BOARD.indexOf('\n    function ', s + 10);
  return BOARD.slice(s, e > s ? e : s + 4000);
}

section('\nアサインのスタッフ別＝進捗の形（番号つき・残り件数・完了数）');

test('renderScheduleListStaff の見出しは進捗と同じ prog-section-header（残りX件（完了 d/t））', function () {
  const fn = body('renderScheduleListStaff');
  assert.ok(/prog-section-header/.test(fn), 'prog-section-header を使う');
  assert.ok(/残り'\s*\+\s*remain\s*\+\s*'件（完了 '\s*\+\s*done\s*\+\s*'\/'\s*\+\s*total/.test(fn),
    '残りX件（完了 d/t）の表記');
  assert.ok(/scheduleProgressData/.test(fn), '完了数は scheduleProgressData（当日の進捗）から数える');
});

test('アサインの行は番号つき（buildSchedItemHtml が sched-order-num を出す）', function () {
  const fn = body('buildSchedItemHtml');
  assert.ok(/sched-order-num/.test(fn), '番号（sched-order-num）を出す');
});

section('\n進捗確認でも担当を▼で変えられる（完成形 §6 #6 を置き換え）');

test('編集ドロワーの担当は読み取り専用でなく ▼（ped-staff-sel）になっている', function () {
  assert.ok(BOARD.indexOf('id="ped-staff-sel"') >= 0, '担当の▼（ped-staff-sel）がある');
  assert.ok(BOARD.indexOf('担当の変更は「アサイン」タブで行います') < 0, '「アサインタブで」の読み取り注記は消す');
  assert.ok(BOARD.indexOf('担当の変更は「準備」タブで行います') < 0, '「準備タブで」の読み取り注記も無い');
});

test('updateEditDrawer は S.cleaners で ▼ の選択肢を作り、今の担当を選ぶ', function () {
  const fn = body('updateEditDrawer');
  assert.ok(/ped-staff-sel/.test(fn), 'ped-staff-sel を使う');
  assert.ok(/S\.cleaners/.test(fn), 'S.cleaners から選択肢を作る');
});

test('changeProgressStaff が saveAssignments に全行を送り、衝突は knownUpdatedAt で検知', function () {
  const fn = body('changeProgressStaff');
  assert.ok(/_staffPendingProgress\s*=\s*true/.test(fn), '二重送信ガード');
  assert.ok(/action:\s*'saveAssignments'/.test(fn), 'saveAssignments を呼ぶ');
  assert.ok(/date:\s*S\.progressDate/.test(fn), '進捗確認の日付で保存');
  assert.ok(/knownUpdatedAt:\s*oldUpdatedAt/.test(fn), '衝突検知トークンを送る');
  assert.ok(/conflict/.test(fn), '衝突（conflict）時はロールバックして知らせる');
});

test('ped-staff-sel の change で確認 → changeProgressStaff を呼ぶ結線がある', function () {
  assert.ok(/getElementById\('ped-staff-sel'\)\.addEventListener\('change'/.test(BOARD), 'change の結線');
  assert.ok(/changeProgressStaff\(/.test(BOARD), 'changeProgressStaff を呼ぶ');
});

console.log('\n' + passed + ' tests passed.');
