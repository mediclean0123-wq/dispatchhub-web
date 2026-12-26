'use strict';

/**
 * cleaner.html 備品リクエストの「すべて」表示を Category ごとに見出し付きで分ける純関数テスト。
 *
 * 対象：
 *  - buildSupplyGroups       : 品目を Category ごとにまとめる（カテゴリ・品目とも元の並び順を保つ）
 *  - buildSupplyItemAreaHtml : 品目を選ぶエリアの HTML
 *      - 「すべて」(catFilter なし) → Category ごとに見出し（.supply-group-title）＋チップのグリッド
 *      - 絞り込み (catFilter あり) → 従来どおり見出しなしの1グリッド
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

function item(displayName, category) { return { displayName: displayName, category: category }; }

function countTitles(htmlStr) {
  return (htmlStr.match(/supply-group-title/g) || []).length;
}
function countChips(htmlStr) {
  return (htmlStr.match(/supply-item-btn/g) || []).length;
}
function countGrids(htmlStr) {
  return (htmlStr.match(/supply-item-grid/g) || []).length;
}

// サンプル：3ジャンル・順不同に混ざった品目
const ITEMS = [
  item('トイレットペーパー', '紙類'),
  item('ボディソープ', 'バス・洗面'),
  item('ティッシュ', '紙類'),
  item('シャンプー', 'バス・洗面'),
  item('キッチンハイター', '洗剤'),
  item('歯ブラシ', 'バス・洗面')
];

// ── buildSupplyGroups ────────────────────────────────────────────────
test('カテゴリは最初に出てきた順、品目は元の並び順を保つ', function() {
  const groups = A.buildSupplyGroups(ITEMS);
  assert.strictEqual(groups.length, 3);
  assert.deepStrictEqual(groups.map(g => g.category), ['紙類', 'バス・洗面', '洗剤']);
  assert.deepStrictEqual(groups[0].items.map(i => i.displayName), ['トイレットペーパー', 'ティッシュ']);
  assert.deepStrictEqual(groups[1].items.map(i => i.displayName), ['ボディソープ', 'シャンプー', '歯ブラシ']);
  assert.deepStrictEqual(groups[2].items.map(i => i.displayName), ['キッチンハイター']);
});

test('Category が空の品目は category "" のグループにまとまる', function() {
  const groups = A.buildSupplyGroups([item('謎のもの', ''), item('紙', '紙類'), item('名無し')]);
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(groups[0].category, '');
  assert.deepStrictEqual(groups[0].items.map(i => i.displayName), ['謎のもの', '名無し']);
  assert.strictEqual(groups[1].category, '紙類');
});

test('displayName が無い品目は捨てる・null/空は空配列', function() {
  assert.deepStrictEqual(A.buildSupplyGroups([]), []);
  assert.deepStrictEqual(A.buildSupplyGroups(null), []);
  const groups = A.buildSupplyGroups([item('', '紙類'), { category: '洗剤' }, item('紙', '紙類')]);
  assert.strictEqual(groups.length, 1);
  assert.deepStrictEqual(groups[0].items.map(i => i.displayName), ['紙']);
});

// ── buildSupplyItemAreaHtml：「すべて」(見出し付き) ────────────────────
test('「すべて」では見出しがジャンルの数だけ出る', function() {
  const out = A.buildSupplyItemAreaHtml(ITEMS, null, [], '品目がありません。');
  assert.strictEqual(countTitles(out), 3, '見出しはカテゴリ数（3）だけ');
  assert.strictEqual(countChips(out), ITEMS.length, 'チップは全品目');
  // 見出しの文言が入っている
  assert.ok(out.indexOf('紙類') >= 0 && out.indexOf('バス・洗面') >= 0 && out.indexOf('洗剤') >= 0);
  // 見出しの並び順（紙類 → バス・洗面 → 洗剤）
  assert.ok(out.indexOf('紙類') < out.indexOf('バス・洗面'));
  assert.ok(out.indexOf('バス・洗面') < out.indexOf('洗剤'));
});

test('「すべて」で品目が無いときは「品目がありません。」', function() {
  const out = A.buildSupplyItemAreaHtml([], null, [], '品目がありません。');
  assert.strictEqual(countTitles(out), 0);
  assert.strictEqual(countChips(out), 0);
  assert.ok(out.indexOf('品目がありません。') >= 0);
});

// ── buildSupplyItemAreaHtml：絞り込み (従来どおり) ─────────────────────
test('ジャンルで絞ると見出しなし・1グリッド・そのジャンルの品目だけ', function() {
  const out = A.buildSupplyItemAreaHtml(ITEMS, 'バス・洗面', [], '品目がありません。');
  assert.strictEqual(countTitles(out), 0, '絞り込み時は見出しを出さない（従来どおり）');
  assert.strictEqual(countGrids(out), 1, 'グリッドは1つ');
  assert.strictEqual(countChips(out), 3, 'バス・洗面の3品目だけ');
  assert.ok(out.indexOf('ボディソープ') >= 0 && out.indexOf('シャンプー') >= 0 && out.indexOf('歯ブラシ') >= 0);
  assert.ok(out.indexOf('トイレットペーパー') < 0, '別ジャンルの品目は出さない');
});

test('絞り込みで該当なしは「品目がありません。」', function() {
  const out = A.buildSupplyItemAreaHtml(ITEMS, '存在しない', [], '品目がありません。');
  assert.strictEqual(countChips(out), 0);
  assert.ok(out.indexOf('品目がありません。') >= 0);
});

// ── 選択状態 ─────────────────────────────────────────────────────────
test('選択中の品目には selected が付く（すべて・絞り込みとも）', function() {
  const all = A.buildSupplyItemAreaHtml(ITEMS, null, ['ティッシュ'], '');
  assert.strictEqual((all.match(/supply-item-btn selected/g) || []).length, 1);
  assert.ok(all.indexOf('data-name="ティッシュ"') >= 0);

  const filtered = A.buildSupplyItemAreaHtml(ITEMS, '紙類', ['ティッシュ'], '');
  assert.strictEqual((filtered.match(/supply-item-btn selected/g) || []).length, 1);
});

console.log('  (' + passed + ' passed)');
