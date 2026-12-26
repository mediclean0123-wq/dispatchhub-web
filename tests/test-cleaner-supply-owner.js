'use strict';

/**
 * cleaner.html の純関数テスト。
 * cleaner.html はインライン <script> に純関数を定義し、末尾で
 *   - LIFF 起動は typeof document/liff のガードで Node では走らせない
 *   - module.exports で純関数だけ公開
 * としている。ここではその純関数を確かめる。
 *
 * 対象：
 *  - buildOwnerDraftText : オーナー向け連絡文の下書き（1行目=URL / 2行目=「清掃完了しております。」、URL 無しは1行）
 *  - buildSupplyPayloads : 複数選択した品目 → addSupplyRequest payload 配列（各 qty:1・メモ共通・重複除外）
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// インライン <script>（src 無し）を取り出して module.exports を得る
const html = fs.readFileSync(require('./_webroot').webPath('cleaner.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
// document/window/liff/CFG/fetch は未定義のまま（末尾の起動はガードで走らない）
new Function('module', m[1])(mod);
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

const MSG = '清掃完了しております。';

// ── buildOwnerDraftText ──────────────────────────────────────────────
test('URL があれば 1行目=URL / 2行目=完了メッセージ', function() {
  const url = 'https://www.dropbox.com/scl/fo/abc/xyz';
  assert.strictEqual(A.buildOwnerDraftText(url), url + '\n' + MSG);
});

test('URL が無ければメッセージ1行だけ（空文字・null・undefined）', function() {
  assert.strictEqual(A.buildOwnerDraftText(''), MSG);
  assert.strictEqual(A.buildOwnerDraftText(null), MSG);
  assert.strictEqual(A.buildOwnerDraftText(undefined), MSG);
});

test('URL の前後空白はトリムして使う / 空白だけなら1行', function() {
  assert.strictEqual(A.buildOwnerDraftText('  https://x  '), 'https://x\n' + MSG);
  assert.strictEqual(A.buildOwnerDraftText('   '), MSG);
});

test('物件名・日付・英語の文面は含まない', function() {
  const out = A.buildOwnerDraftText('https://x');
  assert.ok(out.indexOf('Cleaning is complete') < 0, '英語の文面が残っている');
  assert.ok(out.indexOf('Album') < 0, '英語の Album が残っている');
  // 2行だけ（URL + メッセージ）
  assert.strictEqual(out.split('\n').length, 2);
});

// ── buildSupplyPayloads ──────────────────────────────────────────────
test('複数品目を各 qty:1・メモ共通で payload 化する', function() {
  const out = A.buildSupplyPayloads(['トイレットペーパー', 'ハンドソープ'], 'よろしく', 'A01', '2026-12-09');
  assert.strictEqual(out.length, 2);
  out.forEach(function(p) {
    assert.strictEqual(p.action, 'addSupplyRequest');
    assert.strictEqual(p.propertyName, 'A01');
    assert.strictEqual(p.date, '2026-12-09');
    assert.strictEqual(p.qty, 1);
    assert.strictEqual(p.memo, 'よろしく');
  });
  assert.strictEqual(out[0].item, 'トイレットペーパー');
  assert.strictEqual(out[1].item, 'ハンドソープ');
});

test('重複・空名・前後空白は正規化して除外する', function() {
  const out = A.buildSupplyPayloads(['A', 'A', '', '  ', ' B '], '', 'P', 'D');
  assert.deepStrictEqual(out.map(function(p) { return p.item; }), ['A', 'B']);
});

test('選択なし・null は空配列', function() {
  assert.deepStrictEqual(A.buildSupplyPayloads([], '', 'P', 'D'), []);
  assert.deepStrictEqual(A.buildSupplyPayloads(null, '', 'P', 'D'), []);
});

test('メモ未指定（null）は空文字に正規化', function() {
  const out = A.buildSupplyPayloads(['A'], null, 'P', 'D');
  assert.strictEqual(out[0].memo, '');
});

console.log('  (' + passed + ' passed)');
