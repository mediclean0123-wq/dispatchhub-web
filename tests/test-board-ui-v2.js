'use strict';

/**
 * 管理ボード（board.html）の見た目の一新 v2（B：管理ボード）の基準を固定するテスト。
 * 設計の正本：cleaninghub `docs/plans/2026-12-12-ui-unification-v2.md`（§2・§3-1・§5）。
 *
 * 固定する基準：
 *  (1) 共通トークン・部品：shared-ui.css を読み込み、board の :root は色を共通トークン（--ui-*）に寄せる。
 *  (2) ヘッダーは紺：見出しは u-header--office（紺＝事務系）。緑は見出しに使わない。
 *  (3) 直接の色指定がない：コア配色の色（紺・緑・アクセント・地色・枠線・文字・補助）を、<style> の中に
 *      直接 16進で書かない（すべて --ui-* 経由）。
 *  (4) 文字サイズは5段階のみ：<style> の font-size はすべて var(--fs-xs|--fs-sm|--fs|--fs-lg|--fs-xl)。
 *  (5) 既存の挙動は変えない：タブの並び、①②切り替え（u-seg・初回読み込み・下書き保持）の結線が残る。
 *
 * 実機（スマホ・LINE 内）の見え方は黒木が確認する。ここは Node で担保できる範囲（board.html のソース）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const BOARD = fs.readFileSync(require('./_webroot').webPath('board.html'), 'utf8');
const styleOpen = BOARD.indexOf('<style>');
const styleClose = BOARD.indexOf('</style>');
assert.ok(styleOpen >= 0 && styleClose > styleOpen, '<style> ブロックがある');
const STYLE = BOARD.slice(styleOpen, styleClose);

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function section(s) { console.log(s); }

// ════════════════════════ (1) 共通トークン・部品 ════════════════════════
section('\n(1) shared-ui.css を読み込み、:root を共通トークンに寄せる');

test('shared-ui.css を読み込む', function () {
  assert.ok(/<link[^>]+href="shared-ui\.css"/.test(BOARD), 'shared-ui.css の link がある');
});

test('board の :root は色を共通トークン（var(--ui-*)）に割り当てる（直接の色を置かない）', function () {
  const root = BOARD.match(/:root\s*\{[\s\S]*?\}/)[0];
  [['--header-bg', '--ui-header'], ['--green', '--ui-primary'], ['--accent', '--ui-accent'],
   ['--fg', '--ui-fg'], ['--bg', '--ui-bg'], ['--card', '--ui-card'],
   ['--border', '--ui-border'], ['--muted', '--ui-muted']].forEach(function (p) {
    assert.ok(new RegExp(p[0] + ':\\s*var\\(' + p[1] + '\\)').test(root), p[0] + ' → var(' + p[1] + ')');
  });
});

// ════════════════════════ (2) ヘッダーは紺 ════════════════════════
section('\n(2) ヘッダーは紺（u-header--office）。緑は見出しに使わない');

test('見出しは共通部品 u-header--office（事務系＝紺）', function () {
  assert.ok(/class="app-header u-header u-header--office"/.test(BOARD), 'u-header--office を使う');
  assert.ok(BOARD.indexOf('u-header--field') < 0, '現場系（緑）ヘッダーは使わない');
});

test('ヘッダーの紺は共通トークン（--ui-header）。緑（--ui-primary）を背景にしない', function () {
  // --header-bg は --ui-header（紺）に割り当て済み。.app-header は var(--header-bg) を使う。
  assert.ok(/\.app-header\s*\{[^}]*background:\s*var\(--header-bg\)/.test(STYLE), 'ヘッダー背景は var(--header-bg)＝紺');
});

// ════════════════════════ (3) 直接の色指定がない ════════════════════════
section('\n(3) コア配色の色を <style> の中に直接 16進で書かない（--ui-* 経由）');

test('コア配色の 16進（紺・緑・アクセント・地色・枠線・文字・補助）が <style> に生で無い', function () {
  ['#16315a', '#00a84f', '#2d8fd5', '#eef5fb', '#1e2d3d', '#c8dded', '#4a6480'].forEach(function (hex) {
    const re = new RegExp(hex, 'i');
    assert.ok(!re.test(STYLE), hex + ' を <style> に直接書かない（var(--ui-*) を使う）');
  });
});

// ════════════════════════ (4) 文字サイズは5段階のみ ════════════════════════
section('\n(4) <style> の font-size は5段階トークンのみ');

test('<style> に生の font-size（px/rem/em）が無い', function () {
  const raw = STYLE.match(/font-size:\s*(\.|\d)[^;]*/gi) || [];
  assert.strictEqual(raw.length, 0, '生の font-size が残っている：' + raw.slice(0, 5).join(' / '));
});

test('<style> の font-size はすべて5段階の var(--fs*) のどれか', function () {
  const uses = STYLE.match(/font-size:\s*var\(([^)]+)\)/g) || [];
  const allowed = ['--fs-xs', '--fs-sm', '--fs', '--fs-lg', '--fs-xl'];
  assert.ok(uses.length > 0, 'font-size: var(--fs*) が使われている');
  uses.forEach(function (u) {
    const name = u.match(/var\((--[a-z-]+)\)/)[1];
    assert.ok(allowed.indexOf(name) >= 0, name + ' は5段階のどれか');
  });
});

// ════════════════════════ (5) 既存の挙動は変えない ════════════════════════
section('\n(5) タブの並び・①②切り替えの結線は変えない');

test('タブの並びは 今日の進捗確認 → 準備 → 先の予定（data-tab=progress/schedule/busy）', function () {
  const nav = BOARD.match(/<nav class="tabs[^"]*"[^>]*>[\s\S]*?<\/nav>/)[0];
  const order = (nav.match(/data-tab="(progress|schedule|busy)"/g) || []).map(function (m) { return m.match(/"([a-z]+)"/)[1]; });
  assert.deepStrictEqual(order, ['progress', 'schedule', 'busy'], 'タブの並び');
  // タブは共通部品 u-tabs
  assert.ok(/class="tabs u-tabs"/.test(BOARD), 'u-tabs を使う');
});

test('①②切り替えは共通部品 u-seg。最初は①（is-active）', function () {
  assert.ok(/class="prep-mode-switch u-seg"/.test(BOARD), 'u-seg を使う');
  const b1 = BOARD.match(/id="btn-prep-mode-1"[^>]*>/)[0];
  assert.ok(/u-seg__btn/.test(b1) && /\bis-active\b/.test(b1), '①は u-seg__btn で最初から is-active');
});

test('②は初めて開いたときだけ読み込む／切り替えで下書きは保持（結線が残る）', function () {
  assert.ok(/mode === '2' && !S\.driverSectionLoaded\) loadDriverSection\(\)/.test(BOARD), '②は初回だけ読み込む');
  const ap = BOARD.slice(BOARD.indexOf('function applyPrepMode'), BOARD.indexOf('function updatePrepModeFlag'));
  assert.ok(ap.indexOf('discardDraftForDateChange_') < 0, '切り替えで下書きを捨てない');
  // 切り替えの JS は is-active も切り替える（u-seg の現在地）
  assert.ok(/b1\.classList\.toggle\('is-active'/.test(BOARD) && /b2\.classList\.toggle\('is-active'/.test(BOARD), 'is-active を切り替える');
});

test('運転者未定のときの反映ブロックは operator-board.js のまま（このタスクで触っていない）', function () {
  const OB = fs.readFileSync(require('./_webroot').webPath('operator-board.js'), 'utf8');
  assert.ok(/function vehiclesBlockingReflect_/.test(OB), '反映ブロック（vehiclesBlockingReflect_）が残る');
});

// ════════════════════════ 共通部品の採用（u-*）════════════════════════
section('\n共通部品（u-*）を使う：header/tabs/seg/stat/btn/collapse/empty');

test('件数の箱＝u-stat／説明文＝u-collapse／主な操作＝u-btn／空＝u-empty を使う', function () {
  assert.ok(/class="bstat u-stat"/.test(BOARD), 'u-stat');
  // ②の「使い方」（step2-hint u-collapse）は画面から外した（2026-12-29）ため board.html に u-collapse は無い。
  assert.ok(/u-btn u-btn--reflect/.test(BOARD), 'u-btn--reflect（今すぐ反映）');
  assert.ok(/u-btn u-btn--secondary/.test(BOARD), 'u-btn--secondary（手入力予約など）');
  assert.ok(/class="msg u-empty"/.test(BOARD), 'u-empty（空の表示）');
});

console.log('\n' + passed + ' tests passed.');
