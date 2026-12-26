'use strict';

/**
 * ドライバー画面の見た目の一新「D」（feat/ui-driver-v2）の確認。
 *
 * 設計の正本：dispatchhub `docs/plans/2026-12-12-ui-unification-v2.md`（§2・§3-3・§5）。
 *
 * 動作・API・文言は変えず、見た目だけを共通部品（shared-ui.css）に寄せたことを、
 * ソースの文字列として確認する：
 *   1. 見出しが紺（u-header の office 版）。
 *   2. 押すボタン（出発・到着など）が主ボタン（緑）で高さ 48px 以上。
 *   3. 直接の色指定が増えていない（driver.js / driver-ops.js は生の色なし、
 *      driver.html の <style> は見出しの紺・白フォールバック以外に生の色なし、
 *      旧・画面ごとの配色が消えている）。色・サイズは共通トークンを使う。
 *   4. いまの指示カードは状態の色（--st-*）、今日の予定・乗車割り当ては u-row／u-card／u-badge／u-empty。
 *
 * 既存の driver テストは別ファイルで通し、ここは見た目の固定だけを足す。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = require('./_webroot').webRoot();
const html = fs.readFileSync(path.join(root, 'driver.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'driver.js'), 'utf8');
const ops = fs.readFileSync(path.join(root, 'driver-ops.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'shared-ui.css'), 'utf8');

// driver.html の <style> ブロックだけを取り出す（診断バッジ等のインライン style は対象外）。
const styleBlock = (/<style>([\s\S]*?)<\/style>/.exec(html) || [, ''])[1];

const HEX = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g;
function hexes(src) { return src.match(HEX) || []; }

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── 1. 見出しが紺 ─────────────────────────────────────────────────
console.log('\n見出しが紺（u-header の office 版）');
test('driver.html の見出しは u-header u-header--office（紺）', function () {
  assert.ok(/<header[^>]*class="[^"]*\bu-header\b[^"]*\bu-header--office\b/.test(html),
    'header に u-header u-header--office');
  // shared-ui.css の紺トークンが #16315a であること（見出しの実色）。
  assert.ok(/--header-office\s*:\s*#16315a/.test(css), '--header-office が紺 #16315a');
  assert.ok(!/background:\s*var\(--header-field/.test(styleBlock), '見出しに緑（--header-field）を使わない');
});

// ── 2. 押すボタンが主ボタン（緑）で 48px 以上 ────────────────────────
console.log('\n押すボタン＝主ボタン（緑）・高さ 48px 以上');
test('出発・到着ボタンは --ui-primary（緑）・min-height は現場系トークン', function () {
  assert.ok(/\.ops-btn\s*\{[^}]*background:var\(--ui-primary\)/.test(ops), 'ops-btn の地色が --ui-primary');
  assert.ok(/\.ops-btn\s*\{[^}]*min-height:var\(--ui-btn-h-field\)/.test(ops), 'ops-btn の高さが --ui-btn-h-field');
});
test('--ui-btn-h-field は 48px 以上', function () {
  const m = /--ui-btn-h-field\s*:\s*(\d+)px/.exec(css);
  assert.ok(m, '--ui-btn-h-field がある');
  assert.ok(Number(m[1]) >= 48, '現場系の押すボタンは 48px 以上: ' + m[1] + 'px');
});
test('取消＝灰（--btn-cancel）・送信＝主（--ui-primary）', function () {
  assert.ok(/\.ops-return-cancel\s*\{[^}]*background:var\(--btn-cancel\)/.test(ops), '取消が灰');
  assert.ok(/\.ops-return-submit\s*\{[^}]*background:var\(--ui-primary\)/.test(ops), '送信が主ボタン緑');
});

// ── 3. 直接の色指定が増えていない ────────────────────────────────
console.log('\n直接の色指定が増えていない（共通トークンを使う）');
test('driver.js には生の色（16進）が無い', function () {
  assert.deepStrictEqual(hexes(js), [], 'driver.js の生の色: ' + hexes(js).join(', '));
});
test('driver-ops.js には生の色（16進）が無い', function () {
  assert.deepStrictEqual(hexes(ops), [], 'driver-ops.js の生の色: ' + hexes(ops).join(', '));
});
test('driver.html の <style> は見出しの紺・白フォールバック以外に生の色が無い', function () {
  const allowed = { '#16315a': 1, '#fff': 1, '#ffffff': 1 };
  const bad = hexes(styleBlock).filter(function (h) { return !allowed[h.toLowerCase()]; });
  assert.deepStrictEqual(bad, [], '想定外の生の色: ' + bad.join(', '));
});
test('旧・画面ごとの配色が <style> から消えている', function () {
  ['#1d4ed8', '#f3f4f6', '#111827', '#6b7280', '#b45309', '#065f46', '#374151', '#d1d5db', '#00a84f']
    .forEach(function (old) { assert.ok(styleBlock.indexOf(old) < 0, '旧色 ' + old + ' が残っている'); });
});
test('色・サイズは共通トークンを参照する', function () {
  assert.ok(/background:\s*var\(--ui-bg\)/.test(styleBlock) && /color:\s*var\(--ui-fg\)/.test(styleBlock),
    'driver.html が --ui-bg / --ui-fg を使う');
  ['var(--st-', 'var(--ui-', 'var(--fs-'].forEach(function (tok) {
    assert.ok(ops.indexOf(tok) >= 0, 'driver-ops.js が ' + tok + '…) を使う');
  });
});

// ── 4. 共通部品に置き換え ─────────────────────────────────────────
console.log('\n共通部品（u-card／u-row／u-badge／u-empty／状態の色）に置き換え');
test('いまの指示カードは状態の色（--st-*）で出す', function () {
  assert.ok(/\.ops-card\s*\{[^}]*border-left:6px solid var\(--st-todo\)/.test(ops), 'ops-card に状態の左ボーダー');
  assert.ok(/\.ops-card\.is-moving\s*\{[^}]*var\(--st-moving\)/.test(ops), 'is-moving が --st-moving');
  assert.ok(/\.ops-card\s*\{[^}]*font-size:var\(--ui-field-fs\)/.test(ops), '文字は現場系の大きさ --ui-field-fs');
});
test('今日の予定は u-row＋u-badge、空は u-empty', function () {
  assert.ok(ops.indexOf('u-row ops-tl-row') >= 0, 'タイムラインの行が u-row');
  assert.ok(/u-badge u-badge--/.test(ops), 'タイムラインの状態が u-badge');
  assert.ok(ops.indexOf('<div class="u-empty">予定はまだありません</div>') >= 0, '空が u-empty');
});
test('乗車割り当て（driver.js）は u-card／u-row／u-empty', function () {
  assert.ok(js.indexOf('u-card drv-slot') >= 0, 'スロットが u-card');
  assert.ok(/<div class="u-row"><span class="u-row__main">/.test(js), '停車が u-row');
  assert.ok(js.indexOf('<div class="u-empty">本日の乗車割り当てはありません</div>') >= 0, '空が u-empty');
});

// ── 社内情報を入れない（公開リポジトリ）────────────────────────────
console.log('\n社内情報を入れない（driver.html の <style>）');
test('見出し・部品の CSS に住所/電話/氏名らしき文字列が無い', function () {
  const banned = [/\d{2,4}-\d{2,4}-\d{3,4}/, /マンション\d|号室/];
  banned.forEach(function (re) { assert.ok(!re.test(styleBlock), '疑わしいパターン: ' + re); });
});

console.log('\n' + passed + ' passed');
