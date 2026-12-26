'use strict';

/**
 * pc-admin.html の「前日の準備ステッパー（案B）」純ロジックのテスト。
 *
 * 計画書 2026-12-10-driver-pcadmin-batches.md のバッチP：
 *  - P-1：①②③ の見出し（ステッパー）を上部に出す。pc-admin は「① 清掃員アサイン」が現在地。
 *  - §4：ロジックが薄いので、「現在地のハイライトが現在ページ（＝現在タブ）に付く」ことだけ関数テストする。
 *
 * pc-admin.html のインライン <script> から pcadmin-stepper ブロックだけを取り出して検証する
 * （test-cleaner-view-only.js と同じ「HTML からインライン script を抜き出す」方式）。
 * 社内情報は使わない（この計画では物件名・清掃員名は出てこないロジック）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('pc-admin.html'), 'utf8');
const m = html.match(/pcadmin-stepper:start[^\n]*\*\/\s*([\s\S]*?)\/\*\s*pcadmin-stepper:end/);
assert.ok(m, 'pcadmin-stepper ブロックが pc-admin.html に見つからない');
const mod = { exports: {} };
new Function('module', 'exports', m[1])(mod, mod.exports);
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\npc-admin ステッパー：①②③の呼び方（ガイド §2-3 の正式名）');

test('①②③ は正式名（清掃員アサイン／ドライバーアサイン／移動タスク割り振り）', function () {
  assert.deepStrictEqual(
    A.PC_ADMIN_STEPS.map(function (s) { return s.no + ':' + s.label; }),
    ['1:清掃員アサイン', '2:ドライバーアサイン', '3:移動タスク割り振り']
  );
});

console.log('\npcAdminStepForTab_：現在地（現在タブ）の判定');

test('アサインタブ → ①（現在地）', function () {
  assert.strictEqual(A.pcAdminStepForTab_('assign'), 1);
});
test('配車タブ → ②（現在地）', function () {
  assert.strictEqual(A.pcAdminStepForTab_('vehicle'), 2);
});
test('今日の一覧（結果）・その他のタブ → 現在地なし（0）', function () {
  assert.strictEqual(A.pcAdminStepForTab_('summary'), 0);
  assert.strictEqual(A.pcAdminStepForTab_('master'), 0);
  assert.strictEqual(A.pcAdminStepForTab_('supply'), 0);
  assert.strictEqual(A.pcAdminStepForTab_(''), 0);
  assert.strictEqual(A.pcAdminStepForTab_(undefined), 0);
});
test('pc-admin は③（移動タスク割り振り＝operator の担当）を現在地にしない', function () {
  ['assign', 'vehicle', 'summary', 'master'].forEach(function (t) {
    assert.notStrictEqual(A.pcAdminStepForTab_(t), 3);
  });
});

console.log('\nbuildPcAdminStepper_：現在地ハイライト');

test('アサインタブでは① だけが current', function () {
  var steps = A.buildPcAdminStepper_('assign');
  assert.deepStrictEqual(steps.map(function (s) { return s.current; }), [true, false, false]);
});
test('配車タブでは② だけが current', function () {
  var steps = A.buildPcAdminStepper_('vehicle');
  assert.deepStrictEqual(steps.map(function (s) { return s.current; }), [false, true, false]);
});
test('今日の一覧ではどのステップも current にならない（結果の確認なので参考表示）', function () {
  var steps = A.buildPcAdminStepper_('summary');
  assert.deepStrictEqual(steps.map(function (s) { return s.current; }), [false, false, false]);
});
test('current は常に高々1つ（現在地が2つに付かない）', function () {
  ['summary', 'assign', 'vehicle', 'manual', 'master', 'supply', 'sheets', 'sales', 'calendar', 'assignrules'].forEach(function (t) {
    var n = A.buildPcAdminStepper_(t).filter(function (s) { return s.current; }).length;
    assert.ok(n <= 1, t + ' の current が ' + n + ' 個');
  });
});
test('ステッパーは常に①②③の3段（本数が変わらない）', function () {
  assert.strictEqual(A.buildPcAdminStepper_('assign').length, 3);
  assert.strictEqual(A.buildPcAdminStepper_('summary').length, 3);
});

console.log('\npcAdminStepContext_：補足ラベル');

test('今日の一覧は「結果の確認」を補足として出す', function () {
  assert.ok(A.pcAdminStepContext_('summary').indexOf('結果') >= 0);
});
test('アサイン・配車は補足なし（現在地のハイライトで示すため）', function () {
  assert.strictEqual(A.pcAdminStepContext_('assign'), '');
  assert.strictEqual(A.pcAdminStepContext_('vehicle'), '');
});

console.log('\n  (' + passed + ' passed)');
