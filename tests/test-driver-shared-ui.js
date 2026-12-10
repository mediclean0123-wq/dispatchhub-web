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

const SU = require('../shared-utils.js');
const { ROUTE_TITLE, ROUTE_EMPTY } = require('../driver.js');

const htmlPath = path.join(__dirname, '..', 'driver.html');
const cssPath = path.join(__dirname, '..', 'shared-ui.css');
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

// ── 追加4 ヘッダー：共通トークンに寄せても色は不変 ───────────────────
console.log('\n現場系の緑ヘッダーを共通トークンに寄せる（色は不変）');

// shared-ui.css の :root から CSS 変数の値を1つ取り出す小さなヘルパ。
function cssVar(name) {
  const re = new RegExp('--' + name + '\\s*:\\s*([^;]+);');
  const m = re.exec(css);
  return m ? m[1].trim() : null;
}

test('shared-ui.css の --header-field は従来のベタ書き緑 #00a84f と同じ', function () {
  assert.strictEqual(cssVar('header-field'), '#00a84f');
});

test('shared-ui.css の --header-fg は従来の文字色 白と同じ', function () {
  const fg = cssVar('header-fg');
  assert.ok(fg === '#ffffff' || fg === '#fff', '白（#ffffff / #fff）であること: ' + fg);
});

test('driver.html の header は --header-field / --header-fg トークンを使う', function () {
  assert.ok(/header\s*\{[^}]*background:\s*var\(--header-field/.test(html),
    'header の背景が var(--header-field...) であること');
  assert.ok(/header\s*\{[^}]*color:\s*var\(--header-fg/.test(html),
    'header の文字色が var(--header-fg...) であること');
});

test('フォールバック値は従来のベタ書き色と同じ（未読込でも見た目不変）', function () {
  assert.ok(/var\(--header-field,\s*#00a84f\)/.test(html), 'background のフォールバックが #00a84f');
  assert.ok(/var\(--header-fg,\s*#fff\)/.test(html), 'color のフォールバックが #fff');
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
