'use strict';

/**
 * 共通 UI 基盤 v2（shared-ui.css の「A：共通の部品を足す」）のテスト。
 *
 * 設計の正本：dispatchhub `docs/plans/2026-12-12-ui-unification-v2.md`（§2・§4）。
 *
 * 確認すること：
 *   1. 足したトークン（--ui-* の配色／--fs-xs・--fs-xl／現場系の大きさ）が実在し、値が正しい。
 *   2. 足した u- クラス（u-datebar・u-stat・u-badge・u-seg・u-tabs・u-collapse・
 *      u-empty・u-toast・u-row と、u-btn の 主/副 役割）が実在する。
 *   3. 既存のトークンの値が変わっていない（足すだけで上書きしない）。
 *   4. shared-ui.css に社内情報（物件名・住所・個人名など）の文字列がない。
 *   5. 確認用の見本ページ tests/ui-sample.html も社内情報を含まない（公開しない場所）。
 *
 * これらは新規クラス・新規トークンを「足すだけ」なので、既存画面の見た目は変わらない。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

const root = require('./_webroot').webRoot();
const css = fs.readFileSync(path.join(root, 'shared-ui.css'), 'utf8');

// 「--name: value」が（空白ゆれを許して）存在するか
function hasToken(name, value) {
  const re = new RegExp(name.replace(/[-]/g, '\\-') + '\\s*:\\s*' + value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  return re.test(css);
}

// ── 1. 足したトークン（値つき）────────────────────────────────────
console.log('\nv2：足した配色トークン（--ui-*）');
test('管理ボードの配色8色が正しい値である', function () {
  const pairs = [
    ['--ui-bg', '#eef5fb'], ['--ui-card', '#ffffff'], ['--ui-border', '#c8dded'],
    ['--ui-fg', '#1e2d3d'], ['--ui-muted', '#4a6480'], ['--ui-accent', '#2d8fd5'],
    ['--ui-header', '#16315a'], ['--ui-primary', '#00a84f'],
  ];
  pairs.forEach(function (p) { assert.ok(hasToken(p[0], p[1]), p[0] + ' = ' + p[1]); });
});

console.log('\nv2：文字サイズ5段階（xs/xl を足し、既存は据え置き）');
test('--fs-xs 12px と --fs-xl 20px を足した', function () {
  assert.ok(hasToken('--fs-xs', '12px'), '--fs-xs: 12px');
  assert.ok(hasToken('--fs-xl', '20px'), '--fs-xl: 20px');
});

console.log('\nv2：現場系の大きさ');
test('--ui-field-fs 17px・押すボタンの高さ 48px／事務系 44px', function () {
  assert.ok(hasToken('--ui-field-fs', '17px'), '--ui-field-fs: 17px');
  assert.ok(hasToken('--ui-btn-h-field', '48px'), '--ui-btn-h-field: 48px');
  assert.ok(hasToken('--ui-btn-h-office', '44px'), '--ui-btn-h-office: 44px');
});

// ── 2. 足した u- クラス ───────────────────────────────────────────
console.log('\nv2：足した u- 部品クラス');
test('新しい部品クラスが実在する', function () {
  ['.u-datebar', '.u-datebar__btn', '.u-datebar__label',
   '.u-header__title', '.u-header__actions',
   '.u-stat', '.u-stat__num', '.u-stat__label',
   '.u-badge', '.u-seg', '.u-seg__btn',
   '.u-tabs', '.u-tabs__tab',
   '.u-collapse', '.u-collapse__body',
   '.u-empty', '.u-toast', '.u-row', '.u-row__main']
    .forEach(function (c) { assert.ok(css.indexOf(c) >= 0, 'クラス ' + c); });
});
test('u-btn の役割（主＝緑・副＝紺枠）と現場系/事務系の大きさを足した', function () {
  ['.u-btn--primary', '.u-btn--secondary', '.u-btn--field', '.u-btn--office']
    .forEach(function (c) { assert.ok(css.indexOf(c) >= 0, 'クラス ' + c); });
});
test('u-badge は状態・種類の既存トークンを参照する（新しい色を作らない）', function () {
  ['.u-badge--done', '.u-badge--problem', '.u-badge--type-move', '.u-badge--type-linen']
    .forEach(function (c) { assert.ok(css.indexOf(c) >= 0, 'クラス ' + c); });
  assert.ok(/\.u-badge--done\s*\{[^}]*var\(--st-done\)/.test(css), 'u-badge--done は --st-done を使う');
  assert.ok(/\.u-badge--type-move\s*\{[^}]*var\(--type-move\)/.test(css), 'u-badge--type-move は --type-move を使う');
});
test('u-seg の選択中・u-tabs の現在地は緑（--ui-primary）', function () {
  assert.ok(/\.u-seg__btn\.is-active\s*\{[^}]*var\(--ui-primary\)/.test(css), 'u-seg 選択中=緑');
  assert.ok(/\.u-tabs__tab\.is-active\s*\{[^}]*var\(--ui-primary\)/.test(css), 'u-tabs 現在地=緑');
});
test('u-collapse は <details>（最初は閉じる＝open を足さない）', function () {
  assert.ok(/\.u-collapse\s*>\s*summary/.test(css), 'u-collapse は summary を使う（details 前提）');
});

// ── 3. 既存トークンの値が変わっていない ───────────────────────────
console.log('\nv2：既存トークンの値を変えていない');
test('文字・余白・角丸の既存値が据え置き', function () {
  [['--fs', '15px'], ['--fs-sm', '13px'], ['--fs-lg', '17px'],
   ['--gap', '8px'], ['--card-pad', '10px'], ['--radius', '8px']]
    .forEach(function (p) { assert.ok(hasToken(p[0], p[1]), p[0] + ' = ' + p[1]); });
});
test('状態・種類・ヘッダー・ボタンの既存色が据え置き', function () {
  [['--st-todo', '#9aa0a6'], ['--st-done', '#00a84f'], ['--st-problem', '#d33b3b'],
   ['--type-move', '#1a73e8'], ['--type-return', '#6b7280'], ['--type-linen', '#8e24aa'],
   ['--header-field', '#00a84f'], ['--header-office', '#16315a'], ['--header-fg', '#ffffff'],
   ['--btn-primary', '#00a84f'], ['--btn-cancel', '#6b7280'], ['--btn-danger', '#d33b3b']]
    .forEach(function (p) { assert.ok(hasToken(p[0], p[1]), p[0] + ' = ' + p[1]); });
});
test('清掃員パレット8色が据え置き', function () {
  for (var i = 1; i <= 8; i++) { assert.ok(css.indexOf('--cleaner-' + i + ':') >= 0, '--cleaner-' + i); }
});

// ── 4/5. 社内情報を含めない（公開リポジトリの衛生）──────────────────
console.log('\nv2：社内情報を含めない（shared-ui.css と見本ページ）');
test('番地・電話番号・特定の氏名らしき文字列がない', function () {
  const banned = [/\d{2,4}-\d{2,4}-\d{3,4}/, /東京都|マンション\d|号室/];
  const sample = fs.readFileSync(path.join(root, 'tests', 'ui-sample.html'), 'utf8');
  [['shared-ui.css', css], ['tests/ui-sample.html', sample]].forEach(function (pair) {
    banned.forEach(function (re) {
      assert.ok(!re.test(pair[1]), pair[0] + ' に疑わしいパターンが無い: ' + re);
    });
  });
});

console.log('\n' + passed + ' passed');
