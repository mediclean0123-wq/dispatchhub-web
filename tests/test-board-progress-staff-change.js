'use strict';

/**
 * 進捗確認タブで担当を▼で変える（changeProgressStaff）と、その確認ダイアログ付きの
 * change リスナーの挙動テスト。公開前の修正（2026-12-28）で、
 *   - 古い changeProgressStaff（2026-10-22）と、確認なしで保存する古い change リスナーを削除し、
 *   - 確認でキャンセルしたら saveAssignments を呼ばない／OK なら1回だけ呼ぶ／競合・失敗は元の担当に戻す
 * ことを固定する。
 *
 * board.html のインライン JS には実行ハーネスが無いので、該当関数とリスナーのコールバックを
 * ソースから切り出し、stub（callApi・confirm ほか）を入れた vm コンテキストで実際に動かす。
 */

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const BOARD = fs.readFileSync(require('./_webroot').webPath('board.html'), 'utf8');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
const tick = () => new Promise(function (r) { setTimeout(r, 0); });

// 文字列・コメントを飛ばしつつ、open の '{' に対応する '}' の位置を返す。
function matchBrace(src, open) {
  let depth = 0, i = open;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && n === '*') { i = src.indexOf('*/', i + 2) + 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; }
      i++; continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
    i++;
  }
  throw new Error('brace not matched from ' + open);
}
function extractNamedFunction(name) {
  const i = BOARD.indexOf('function ' + name + '(');
  assert.ok(i >= 0, name + ' が見つかる');
  const open = BOARD.indexOf('{', i);
  return BOARD.slice(i, matchBrace(BOARD, open) + 1);
}
function extractListenerCallback(anchor) {
  const i = BOARD.indexOf(anchor);
  assert.ok(i >= 0, 'リスナー（' + anchor + '）が見つかる');
  const fnStart = BOARD.indexOf('function', i);
  const open = BOARD.indexOf('{', fnStart);
  return BOARD.slice(fnStart, matchBrace(BOARD, open) + 1);
}

const CPS_SRC = extractNamedFunction('changeProgressStaff');
const CB_SRC  = extractListenerCallback("getElementById('ped-staff-sel').addEventListener('change'");

function baseCtx(extra) {
  const ctx = Object.assign({
    _staffPendingProgress: false,
    S: {
      progressItems: [
        { propertyName: 'P1', uid: 'u1', staff: '田中', order: 1 },
        { propertyName: 'P2', uid: 'u2', staff: '山田', order: 2 }
      ],
      progressDate: '2026-12-28',
      progressAssignUpdatedAt: 'T0',
      editDrawerProp: 'P1'
    },
    calls: [],
    _apiResult: Promise.resolve({ ok: true }),
    callApi: function (req) { ctx.calls.push(req); return ctx._apiResult; },
    updateProgressStats: function () {},
    renderProgressStaff: function () {},
    renderProgressArea: function () {},
    updateEditDrawer: function () {},
    toast: function () {},
    handleUnauthorized: function () {},
    confirm: function () { return true; },
    changeProgressStaff: function () { ctx._cpsCalls = (ctx._cpsCalls || 0) + 1; ctx._cpsArgs = Array.prototype.slice.call(arguments); },
    Promise: Promise, setTimeout: setTimeout, console: console
  }, extra || {});
  vm.createContext(ctx);
  return ctx;
}
function staffOf(ctx, pn) {
  let s = null; ctx.S.progressItems.forEach(function (i) { if (i.propertyName === pn) s = i.staff; }); return s;
}

console.log('\n進捗確認の担当▼：確認ダイアログの結線');

test('確認でキャンセルしたら changeProgressStaff（＝saveAssignments）を呼ばない・値を元に戻す', function () {
  const ctx = baseCtx({ confirm: function () { return false; } });
  const cb = vm.runInContext('(' + CB_SRC + ')', ctx);
  const sel = { value: '鈴木', dataset: { pedStaffProp: 'P1' } };  // 田中→鈴木 に変えようとする
  cb.call(sel);
  assert.strictEqual(ctx._cpsCalls || 0, 0, 'キャンセルなら changeProgressStaff を呼ばない');
  assert.strictEqual(sel.value, '田中', 'セレクトの値は元の担当に戻る');
});

test('確認で OK なら changeProgressStaff を1回だけ呼ぶ', function () {
  const ctx = baseCtx({ confirm: function () { return true; } });
  const cb = vm.runInContext('(' + CB_SRC + ')', ctx);
  const sel = { value: '鈴木', dataset: { pedStaffProp: 'P1' } };
  cb.call(sel);
  assert.strictEqual(ctx._cpsCalls, 1, 'OK なら1回だけ呼ぶ');
  assert.deepStrictEqual(ctx._cpsArgs, ['P1', '鈴木'], '物件・新担当を渡す');
});

test('同じ担当を選び直したら何もしない（確認も保存もしない）', function () {
  let confirmed = 0;
  const ctx = baseCtx({ confirm: function () { confirmed++; return true; } });
  const cb = vm.runInContext('(' + CB_SRC + ')', ctx);
  const sel = { value: '田中', dataset: { pedStaffProp: 'P1' } };  // 変更なし
  cb.call(sel);
  assert.strictEqual(confirmed, 0, '変更が無ければ確認しない');
  assert.strictEqual(ctx._cpsCalls || 0, 0, '変更が無ければ呼ばない');
});

console.log('\nchangeProgressStaff：保存と衝突・失敗のロールバック');

test('成功：saveAssignments を1回だけ呼び、トークンを更新する', async function () {
  const ctx = baseCtx({ _apiResult: Promise.resolve({ ok: true, latestUpdatedAt: 'T1' }) });
  vm.runInContext(CPS_SRC, ctx);
  ctx.changeProgressStaff('P1', '鈴木');
  await tick();
  const saves = ctx.calls.filter(function (c) { return c.action === 'saveAssignments'; });
  assert.strictEqual(saves.length, 1, 'saveAssignments は1回');
  assert.strictEqual(saves[0].date, '2026-12-28', '進捗確認の日付で保存');
  assert.strictEqual(saves[0].knownUpdatedAt, 'T0', '衝突検知トークンを送る');
  assert.strictEqual(staffOf(ctx, 'P1'), '鈴木', '担当は変更後のまま');
  assert.strictEqual(ctx.S.progressAssignUpdatedAt, 'T1', 'トークンを更新');
});

test('競合（conflict）：元の担当に戻す', async function () {
  const ctx = baseCtx({ _apiResult: Promise.resolve({ ok: false, error: 'conflict' }) });
  vm.runInContext(CPS_SRC, ctx);
  ctx.changeProgressStaff('P1', '鈴木');
  await tick();
  assert.strictEqual(staffOf(ctx, 'P1'), '田中', '競合なら元の担当に戻る');
});

test('通信失敗（reject）：元の担当に戻す', async function () {
  const ctx = baseCtx({ _apiResult: Promise.reject(new Error('net')) });
  vm.runInContext(CPS_SRC, ctx);
  ctx.changeProgressStaff('P1', '鈴木');
  await tick(); await tick();
  assert.strictEqual(staffOf(ctx, 'P1'), '田中', '失敗なら元の担当に戻る');
});

(async function () {
  // 非同期テストの完了を待ってから件数を出す（簡易）。
  await tick(); await tick(); await tick();
  console.log('\n' + passed + ' tests passed.');
})();
