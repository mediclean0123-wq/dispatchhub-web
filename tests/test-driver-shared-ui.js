'use strict';

/**
 * ドライバー画面の共通 UI 基盤（shared-ui.css / shared-utils.js）取り込みテスト。
 *
 * バッチ D は共通基盤が未マージだったため「仮の既存クラス」で実装していた。
 * ここでは、仮実装を共通部品へ差し替えても【見た目と動作が変わらない】ことを固定する：
 *   - 用語「移動タスク」は共通基盤の正本 taskTypeLabel('move') から取る（文字列は同一）。
 *   - 現場系の緑ヘッダーは共通トークン --header-field / --header-fg に寄せる。
 *     トークンの値が従来のベタ書き色（#00a84f／#fff）と同じであることを突き合わせる。
 *   - driver.html が shared-ui.css / shared-utils.js を読み込み、
 *     shared-utils.js は driver.js（defer）より前に居る（実行時に window.SharedUtils がある）。
 *
 * 社内情報は入れない（物件名・個人名・住所などを持たない）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SU = require('./_webroot').webRequire('shared-utils.js');
const { ROUTE_TITLE, ROUTE_EMPTY } = require('./_webroot').webRequire('driver.js');

const htmlPath = require('./_webroot').webPath('driver.html');
const cssPath = require('./_webroot').webPath('shared-ui.css');
const html = fs.readFileSync(htmlPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── 追加3 用語：共通基盤の正本から取る（文字列は従来と同一）─────────
console.log('\n用語「移動タスク」を共通基盤の正本から取る（文字は不変）');

test('ROUTE_TITLE は taskTypeLabel(\'move\') と同じで「移動タスク」のまま', function () {
  assert.strictEqual(SU.taskTypeLabel('move'), '移動タスク');
  assert.strictEqual(ROUTE_TITLE, SU.taskTypeLabel('move'));
  assert.strictEqual(ROUTE_TITLE, '移動タスク');
});

test('ROUTE_EMPTY の文言は従来と同一（まだ移動タスクはありません）', function () {
  assert.strictEqual(ROUTE_EMPTY, 'まだ移動タスクはありません');
  assert.ok(ROUTE_EMPTY.indexOf('送り順') < 0 && ROUTE_EMPTY.indexOf('停車') < 0);
});

// ── v2 ヘッダー：緑→紺（u-header の office 版）。色はトークンのまま。────
// 見た目の一新 v2（設計の正本 2026-12-12-ui-unification-v2.md §2・§3-3）で、
// 全画面の見出しを管理ボードと同じ紺（#16315a）にそろえる。driver の見出しは
// 共通部品 .u-header--office（紺）を使い、日付の切り替えは .u-datebar を使う。
console.log('\n見出しを紺に（u-header office）・日付は u-datebar');

// shared-ui.css の :root から CSS 変数の値を1つ取り出す小さなヘルパ。
function cssVar(name) {
  const re = new RegExp('--' + name + '\\s*:\\s*([^;]+);');
  const m = re.exec(css);
  return m ? m[1].trim() : null;
}

test('shared-ui.css の --header-office は紺 #16315a', function () {
  assert.strictEqual(cssVar('header-office'), '#16315a');
});

test('shared-ui.css の --header-fg は白', function () {
  const fg = cssVar('header-fg');
  assert.ok(fg === '#ffffff' || fg === '#fff', '白（#ffffff / #fff）であること: ' + fg);
});

test('driver.html の見出しは u-header の office 版（紺）を使う', function () {
  assert.ok(/<header[^>]*class="[^"]*\bu-header\b[^"]*\bu-header--office\b/.test(html),
    'header が u-header u-header--office であること');
  assert.ok(/\.u-header--office\s*\{[^}]*background:\s*var\(--header-office/.test(html),
    '見出しの背景が var(--header-office...) であること');
  // 旧・現場系の緑ヘッダー（--header-field）を見出しに使っていないこと。
  assert.ok(!/background:\s*var\(--header-field/.test(html), '見出しに緑（--header-field）を使わない');
});

test('フォールバック値はトークンと同じ紺・白（未読込でも紺のまま）', function () {
  assert.ok(/var\(--header-office,\s*#16315a\)/.test(html), 'background のフォールバックが #16315a');
  assert.ok(/var\(--header-fg,\s*#fff\)/.test(html), 'color のフォールバックが #fff');
});

test('日付の切り替えは共通部品 u-datebar（id はそのまま）', function () {
  assert.ok(/class="u-datebar"/.test(html), 'u-datebar を使う');
  ['nav-prev', 'nav-today', 'nav-next', 'date-label'].forEach(function (id) {
    assert.ok(html.indexOf('id="' + id + '"') >= 0, 'id=' + id + ' を保つ（driver.js が使う）');
  });
});

// ── 取り込み：driver.html が基盤を読み込む（順序も）────────────────
console.log('\ndriver.html が共通基盤を読み込む（shared-utils は driver.js より前）');

test('shared-ui.css と shared-utils.js を読み込む', function () {
  assert.ok(/<link[^>]+href="shared-ui\.css/.test(html), 'shared-ui.css を link する');
  assert.ok(/<script[^>]+src="shared-utils\.js/.test(html), 'shared-utils.js を読み込む');
});

test('shared-utils.js は driver.js より前（defer 実行時に window.SharedUtils がある）', function () {
  const iShared = html.indexOf('shared-utils.js');
  const iDriver = html.indexOf('driver.js');
  assert.ok(iShared > -1 && iDriver > -1 && iShared < iDriver,
    'shared-utils.js の読み込みが driver.js より前にあること');
});

test('shared-utils.js は defer を付けない（driver.js の defer 実行前に居させる）', function () {
  const m = /<script[^>]+src="shared-utils\.js[^>]*>/.exec(html);
  assert.ok(m, 'shared-utils.js の script タグがある');
  assert.ok(m[0].indexOf('defer') < 0, 'shared-utils.js に defer を付けない');
});

console.log('\n' + passed + ' passed');
