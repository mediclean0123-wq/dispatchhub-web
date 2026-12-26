'use strict';

/**
 * 清掃員画面の見た目の一新「E」（feat/ui-cleaner-v2）の確認。
 *
 * 設計の正本：cleaninghub `docs/plans/2026-12-12-ui-unification-v2.md`（§2・§3-4・§5）。
 *
 * 動作・API・英語の文言は変えず、見た目だけを共通基盤（shared-ui.css）に寄せたことを、
 * ソースの文字列として確認する：
 *   1. shared-ui.css を読み込む。見出しが紺（--ui-header）。本文は現場用の基準（--fs-lg＝17px）。
 *   2. 押すボタン（開始・ほぼ完了・完了・写真・備品）は高さ 48px 以上（--ui-btn-h-field）。
 *   3. 直接の色・サイズ指定が共通トークンへ置き換わっている
 *      （<style> 内の生の色はすべて var() のフォールバックのみ、font-size に rem が残っていない）。
 *   4. 物件カードは状態の色（左ボーダー＋淡い地色）、バッジは状態トークン。
 *   5. 写真・提出・チェックリスト・英語表示が崩れていない（インライン script が通り、
 *      写真/チェックリスト/ボタンのクラスと英語辞書が残っている）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = require('./_webroot').webRoot();
const html = fs.readFileSync(path.join(root, 'cleaner.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'shared-ui.css'), 'utf8');
const style = (/<style>([\s\S]*?)<\/style>/.exec(html) || [, ''])[1];

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function tokenPx(name) { const m = new RegExp('--' + name + '\\s*:\\s*(\\d+)px').exec(css); return m ? Number(m[1]) : null; }

// ── 5. まず：インライン script が壊れていない（＝動作・文言のロジックが無事）──
console.log('\nインライン script が通る（写真・提出・英語のロジックは無事）');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', m[1])(mod);
const A = mod.exports;
test('純関数が今までどおり公開される（JS を壊していない）', function () {
  ['shouldShowPendingBlock', 'buildSupplySummary', 'buildSupplyByProperty', 'countPendingSupplies']
    .forEach(function (fn) { assert.strictEqual(typeof A[fn], 'function', fn + ' が関数'); });
});

// ── 1. 共通基盤・紺ヘッダー・現場用の本文サイズ ─────────────────────
console.log('\n共通基盤を読み込み／見出しが紺／本文が現場用の基準');
test('shared-ui.css を読み込む', function () {
  assert.ok(/<link[^>]+href="shared-ui\.css/.test(html), 'shared-ui.css を link する');
});
test('見出しが紺（--ui-header、#16315a）', function () {
  assert.ok(/\.header\s*\{[^}]*background:\s*var\(--ui-header/.test(style), '.header の背景が var(--ui-header...)');
  assert.ok(/--ui-header\s*:\s*#16315a/.test(css) || /--header-office\s*:\s*#16315a/.test(css), '紺トークンが #16315a');
  assert.ok(!/\.header\s*\{[^}]*background:\s*var\(--green/.test(style), '見出しに緑（--green）を使わない');
});
test('本文は現場用の基準（--fs-lg＝17px）', function () {
  assert.ok(/body\s*\{[^}]*font-size:\s*var\(--fs-lg\)/.test(style), 'body の font-size が var(--fs-lg)');
  assert.strictEqual(tokenPx('fs-lg'), 17, '--fs-lg が 17px');
});

// ── 2. 押すボタンが 48px 以上 ────────────────────────────────────
console.log('\n押すボタンが 48px 以上（現場系トークン）');
test('.btn / 備品のボタンは min-height に --ui-btn-h-field を使う', function () {
  assert.ok(/\.btn\s*\{[^}]*min-height:\s*var\(--ui-btn-h-field\)/.test(style), '.btn が --ui-btn-h-field');
  assert.ok(/\.btn-deliver\s*\{[^}]*min-height:\s*var\(--ui-btn-h-field\)/.test(style), '.btn-deliver が --ui-btn-h-field');
});
test('--ui-btn-h-field は 48px 以上', function () {
  assert.ok(tokenPx('ui-btn-h-field') >= 48, '48px 以上: ' + tokenPx('ui-btn-h-field'));
});

// ── 3. 直接の色・サイズが共通トークンへ ──────────────────────────
console.log('\n直接の色・サイズが共通トークンへ置き換わっている');
test('<style> の生の色はすべて var() のフォールバックのみ（直接の色がない）', function () {
  const bare = (style.replace(/var\([^)]*\)/g, '').match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []);
  assert.deepStrictEqual(bare, [], 'var() の外に生の色: ' + bare.join(', '));
});
test('<style> の font-size に rem が残っていない（--fs-* を使う）', function () {
  assert.ok(!/font-size:[^;}]*rem/.test(style), 'font-size に rem が残っている');
  assert.ok(/font-size:\s*var\(--fs/.test(style), 'font-size に --fs-* を使う');
});
test('この画面のトークン名は shared-ui の共通トークンへ寄せている（エイリアス）', function () {
  assert.ok(/--green:\s*var\(--ui-primary/.test(style), '--green → --ui-primary');
  assert.ok(/--bg:\s*var\(--ui-bg/.test(style) && /--card:\s*var\(--ui-card/.test(style), '--bg/--card → --ui-*');
});

// ── 4. 物件カードの状態色／バッジ ────────────────────────────────
console.log('\n物件カードは状態の色、バッジは状態トークン');
test('prop-card は状態の左ボーダー（＋淡い地色）', function () {
  assert.ok(/\.prop-card\s*\{[^}]*border-left:\s*4px solid var\(--st-todo\)/.test(style), 'prop-card に状態の左ボーダー');
  assert.ok(/\.prop-card\.is-done\s*\{[^}]*var\(--st-done\)/.test(style), 'is-done が --st-done');
  assert.ok(/\.prop-card\.is-doing\s*\{[^}]*var\(--st-assigned-bg\)/.test(style), 'is-doing が淡い地色');
  assert.ok(html.indexOf('prop-card is-') >= 0, '一覧の描画で is-<status> を付ける');
});
test('バッジは状態トークン（--st-*）を使う', function () {
  assert.ok(/\.badge-done\s*\{[^}]*var\(--st-done\)/.test(style), 'badge-done が --st-done');
  assert.ok(/\.badge-problem\s*\{[^}]*var\(--st-problem\)/.test(style), 'badge-problem が --st-problem');
});

// ── 5. 写真・提出・チェックリスト・英語表示が崩れていない ───────────
console.log('\n写真・提出・チェックリスト・英語表示が崩れていない（クラス・辞書が残る）');
test('写真・チェックリスト・ボタンのクラスが残っている', function () {
  ['photo-modal', 'photo-skip-reason-btn', 'photo-unconfirmed-badge', 'task-item',
   'btn-start', 'btn-finish', 'btn-almost', 'btn-deliver', 'btn-skip', 'btn-photo-url']
    .forEach(function (c) { assert.ok(html.indexOf(c) >= 0, 'クラス ' + c + ' が残っている'); });
});
test('英語の辞書（en）と文言が残っている（英語の意味を変えない）', function () {
  assert.ok(/\ben\s*:/.test(html), '辞書に en がある');
  assert.ok(html.indexOf('Retry') >= 0, '英語の文言（Retry）が残っている');
});

// ── 公開リポジトリの衛生（追加分に社内情報を入れない）───────────────
console.log('\n<style> に社内情報らしき文字列がない');
test('住所・電話・氏名らしき文字列が <style> にない', function () {
  [/\d{2,4}-\d{2,4}-\d{3,4}/, /マンション\d|号室/].forEach(function (re) {
    assert.ok(!re.test(style), '疑わしいパターン: ' + re);
  });
});

console.log('\n' + passed + ' passed');
