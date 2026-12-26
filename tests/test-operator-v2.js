'use strict';

/**
 * オペレーター画面の見た目の一新「C」（feat/ui-operator-v2）の確認。
 * 設計の正本：cleaninghub docs/plans/2026-12-12-ui-unification-v2.md（§2・§3・§5）。
 *
 * 見た目だけを共通基盤（shared-ui.css）に寄せたこと（動作・API・文言の意味は不変）を、ソース文字列で確認：
 *   1. shared-ui.css を読み込む。見出しが紺（--ui-header）。本文は共通トークン。
 *   2. <style> に直接の色（16進）が無い（独自トークンは共通トークンのエイリアス）。
 *   3. font-size は5段階トークン（--fs-*）のみ（rem/px 直値が無い）。
 *   4. 清掃員レーンの各物件に「同日イン／インなし」バッジ（u-badge・管理ボードと同じ色/文言）。
 *   5. 共通部品（u-empty／u-collapse／u-badge）を使う。インライン script は壊れていない。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = require('./_webroot').webRoot();
const html = fs.readFileSync(path.join(root, 'operator.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'shared-ui.css'), 'utf8');
const style = (/<style>([\s\S]*?)<\/style>/.exec(html) || [, ''])[1];

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function rule(sel) { const m = style.match(new RegExp(sel + '\\s*\\{([^}]*)\\}')); return m ? m[1] : null; }

// ── 1. 共通基盤・紺ヘッダー ───────────────────────────────────────
console.log('\n共通基盤を読み込み／見出しが紺');
test('shared-ui.css を読み込む', function () {
  assert.ok(/<link[^>]+href="shared-ui\.css/.test(html), 'shared-ui.css を link する');
});
test('見出しが紺（--ui-header＝#16315a・緑は使わない）', function () {
  const h = rule('\\.header');
  assert.ok(h, '.header の CSS がある');
  assert.ok(/background:\s*var\(--ui-header\)/.test(h), '.header の背景が var(--ui-header)');
  assert.ok(!/background:\s*var\(--green\)/.test(h), '見出しに緑（--green）を使わない');
  assert.ok(/--ui-header\s*:\s*#16315a/.test(css), '--ui-header が紺 #16315a');
});
test('独自トークンは共通トークンのエイリアス（直接の色を :root に持たない）', function () {
  assert.ok(/--green:\s*var\(--ui-primary\)/.test(style), '--green → --ui-primary');
  assert.ok(/--bg:\s*var\(--ui-bg\)/.test(style) && /--card:\s*var\(--ui-card\)/.test(style), '--bg/--card → --ui-*');
  assert.ok(!/--type-move:\s*#/.test(style), '種類の色は独自値を持たず shared の --type-* を使う');
});

// ── 2. 直接の色が無い ─────────────────────────────────────────────
console.log('\n<style> に直接の色（16進）が無い');
test('<style> に 16進カラーが1つも無い（すべて共通トークン）', function () {
  const hex = style.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || [];
  assert.deepStrictEqual(hex, [], '16進が残っている: ' + hex.join(', '));
});

// ── 3. font-size は5段階トークンのみ ─────────────────────────────
console.log('\nfont-size は5段階トークンのみ');
test('<style> の font-size に rem/px 直値が無い', function () {
  assert.ok(!/font-size:[^;}]*(rem|px)/.test(style), 'font-size に rem/px 直値が残っている');
});
test('font-size はすべて --fs の5段階（xs/sm/base/lg/xl）', function () {
  const uses = style.match(/font-size:\s*var\((--fs[a-z-]*)\)/g) || [];
  assert.ok(uses.length > 0, 'font-size に --fs-* を使う');
  const ok = { '--fs-xs': 1, '--fs-sm': 1, '--fs': 1, '--fs-lg': 1, '--fs-xl': 1 };
  uses.forEach(function (u) {
    const t = /var\((--fs[a-z-]*)\)/.exec(u)[1];
    assert.ok(ok[t], '5段階のいずれか: ' + t);
  });
});

// ── 4. 同日イン／インなしバッジ ──────────────────────────────────
console.log('\n清掃員レーンに同日イン／インなしバッジ（u-badge・管理ボードと同じ）');
test('a.sameDayIn で 同日イン（青）／インなし（灰）を u-badge で出す', function () {
  assert.ok(/a\.sameDayIn/.test(html), 'getOperatorBoard の sameDayIn を使う');
  assert.ok(html.indexOf('u-badge op-badge-in') >= 0 && html.indexOf('同日イン') >= 0, '同日イン（u-badge）');
  assert.ok(html.indexOf('u-badge op-badge-out') >= 0 && html.indexOf('インなし') >= 0, 'インなし（u-badge）');
});
test('バッジの色は管理ボードと同じ（同日イン＝青/移動トークン、インなし＝灰）', function () {
  assert.ok(/\.op-badge-in\s*\{[^}]*var\(--st-moving\)/.test(style), '同日イン＝青（--st-moving）');
  assert.ok(/\.op-badge-out\s*\{[^}]*var\(--st-todo\)/.test(style) || /\.op-badge-out\s*\{[^}]*var\(--ui-muted\)/.test(style), 'インなし＝灰');
});

// ── 5. 共通部品／script 健全性 ───────────────────────────────────
console.log('\n共通部品を使う／インライン script は壊れていない');
test('空の表示は u-empty、②の説明は u-collapse（折りたたみ・最初は閉じる）', function () {
  assert.ok(html.indexOf('u-empty lane-empty') >= 0, '空の表示が u-empty');
  assert.ok(/<details class="step2-hint u-collapse"/.test(html), '②の説明が u-collapse（details・open なし＝閉じる）');
  assert.ok(!/<details class="step2-hint u-collapse"[^>]*\bopen\b/.test(html), '最初は閉じている（open を付けない）');
});
test('インライン script は今も読み込め、純関数が export される（JS を壊していない）', function () {
  const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
  assert.ok(m, 'インライン script がある');
  const mod = { exports: {} };
  new Function('module', 'OperatorBoard', m[1])(mod, require(path.join(root, 'operator-board.js')));
  ['buildVehicleTimeline_', 'buildBatchPayload_', 'buildMovePool_'].forEach(function (fn) {
    assert.strictEqual(typeof mod.exports[fn], 'function', fn);
  });
});

// ── 公開リポジトリの衛生 ─────────────────────────────────────────
console.log('\n<style> に社内情報らしき文字列が無い');
test('住所・電話・氏名らしき文字列が <style> に無い', function () {
  [/\d{2,4}-\d{2,4}-\d{3,4}/, /マンション\d|号室/].forEach(function (re) {
    assert.ok(!re.test(style), '疑わしいパターン: ' + re);
  });
});

console.log('\n' + passed + ' passed');
