'use strict';

/**
 * cleaner.html 閲覧のみ（今日以外）の挙動の純関数テスト。
 *
 * 対象：
 *  - shouldShowPendingBlock : 完了ブロックの案内（未確認の備品があります…）を出すか。
 *    今日を見ているときだけ出す（閲覧のみの日は出さない）。状態は DOING / TODO のときだけ。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('cleaner.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', m[1])(mod);
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── 今日を見ているとき：従来どおりの表示（変えない）──────────────────
test('今日・PENDING あり・DOING → 出す', function() {
  assert.strictEqual(A.shouldShowPendingBlock(true, 'DOING', true), true);
});
test('今日・PENDING あり・TODO → 出す', function() {
  assert.strictEqual(A.shouldShowPendingBlock(true, 'TODO', true), true);
});
test('今日・PENDING あり・ALMOST / DONE → 出さない（従来どおり）', function() {
  assert.strictEqual(A.shouldShowPendingBlock(true, 'ALMOST', true), false);
  assert.strictEqual(A.shouldShowPendingBlock(true, 'DONE', true), false);
});
test('今日・PENDING なし → 出さない（従来どおり）', function() {
  assert.strictEqual(A.shouldShowPendingBlock(false, 'DOING', true), false);
  assert.strictEqual(A.shouldShowPendingBlock(false, 'TODO', true), false);
});

// ── 閲覧のみ（今日以外）：この修正で必ず出さない ─────────────────────
test('今日以外・PENDING あり・DOING → 出さない（修正点）', function() {
  assert.strictEqual(A.shouldShowPendingBlock(true, 'DOING', false), false);
});
test('今日以外・PENDING あり・TODO → 出さない（修正点）', function() {
  assert.strictEqual(A.shouldShowPendingBlock(true, 'TODO', false), false);
});

console.log('  (' + passed + ' passed)');
