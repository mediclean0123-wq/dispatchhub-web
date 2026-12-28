'use strict';

/**
 * オペレーター画面 段階T1（ドライバー別テーブルの表示）の不変条件テスト。
 *
 * T1 は「表示のみ」の変更（CSS ＋ 高さ合わせの小さな JS）なので、ここでは
 *  (A) 新レイアウトの CSS 契約（横並び・45vw・スナップ・ヘッダー固定・旧レーン切替の撤去）
 *  (B) 列の縦スクロール域を保つ fitTimelineHeight_ が仕込まれていること
 *  (C) 既存の純関数（アダプタ層）がそのまま読み込める＝描画ロジックを壊していないこと
 * を、operator.html の実ファイルに対して確かめる。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('operator.html'), 'utf8');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// 先頭に出てくる「selector { ... }」の中身（宣言部）を返す。@media 内の重複定義ではなく基本規則を見たいので最初の一致。
function ruleBody(selectorRegexSrc) {
  var re = new RegExp(selectorRegexSrc + '\\s*\\{([^}]*)\\}');
  var m = html.match(re);
  assert.ok(m, 'CSS 規則が見つからない: ' + selectorRegexSrc);
  return m[1];
}

console.log('\nT1-A：ドライバー別テーブルの CSS 契約');

test('.timeline は（スマホでも）横並び＝flex-direction: row・横スクロール', function () {
  var body = ruleBody('\\.timeline');
  assert.ok(/flex-direction:\s*row/.test(body), 'flex-direction: row');
  assert.ok(/overflow-x:\s*auto/.test(body), 'overflow-x: auto（横スクロール）');
  assert.ok(/flex-wrap:\s*nowrap/.test(body), '列は折り返さない');
});

test('.timeline は横スクロールのスナップ＋iOS 慣性スクロール', function () {
  var body = ruleBody('\\.timeline');
  assert.ok(/scroll-snap-type:\s*x\s+proximity/.test(body), 'scroll-snap-type: x proximity');
  assert.ok(/-webkit-overflow-scrolling:\s*touch/.test(body), '慣性スクロール');
});

test('.tl-col は 1画面に約2人分（45vw）・列ごとにスナップ・縦は中身ぶん伸びる（列内スクロールはしない）', function () {
  var body = ruleBody('\\.tl-col');
  assert.ok(/flex:\s*0\s+0\s+45vw/.test(body), '列幅 45vw（約2人分）');
  assert.ok(/scroll-snap-align:\s*start/.test(body), 'scroll-snap-align: start');
  // operator-layout-tune：列の中で縦スクロールを切り、中身ぶん縦に伸ばす
  // （移動タスクが多い車は、入り切らないぶんをページ全体の縦スクロールで見る）。
  assert.ok(!/overflow:\s*hidden\s+auto/.test(body) && !/overflow-y:\s*auto/.test(body),
    '列の中では縦スクロールしない（中身ぶん伸ばしてページで見る）');
});

test('ドライバー名バーは列の中で上に固定（sticky top:0）＝縦スクロールでも誰の列か分かる', function () {
  var body = ruleBody('\\.tl-col\\s+\\.veh-head');
  assert.ok(/position:\s*sticky/.test(body), 'position: sticky');
  assert.ok(/top:\s*0/.test(body), 'top: 0');
});

test('旧スマホ挙動（選んだ車の列だけ表示）の CSS は撤去＝全ドライバーの列が出る', function () {
  // ".tl-col:not(.is-current-car) { display: none }" は消えている（クラス名が JS に残るだけ）
  assert.ok(!/\.tl-col:not\(\.is-current-car\)\s*\{\s*display:\s*none/.test(html),
    '非選択列を隠す CSS が残っている');
});

test('車の切り替えタブは隠し、「前日から初期値」「＋タイムズ」ボタンは残す', function () {
  // 切り替えタブは隠すが、tl-init-btn と tl-add-vehicle-btn（＋タイムズ）は例外で出す。
  // ＋タイムズは operator-board.js が car-tabs に描くので operator.html のソースには出ない（CSS の例外だけ確認）。
  assert.ok(/#car-tabs\s+\.car-tab:not\(\.tl-init-btn\):not\(\.tl-add-vehicle-btn\)\s*\{\s*display:\s*none/.test(html),
    '切り替えタブを隠す規則（init・＋タイムズは例外）');
});

console.log('\nT1-B：列の縦スクロール域を保つ高さ合わせ');

test('fitTimelineHeight_ が定義され、車レーンが隠れているときは測らない', function () {
  assert.ok(/function\s+fitTimelineHeight_\s*\(/.test(html), 'fitTimelineHeight_ の定義');
  var m = html.match(/function\s+fitTimelineHeight_\s*\([\s\S]*?\n  \}/);
  assert.ok(m, '関数本体');
  assert.ok(/lane\.hidden/.test(m[0]), '車レーンが隠れていたら測らない（高さが取れない）');
  assert.ok(/innerHeight/.test(m[0]) && /getBoundingClientRect/.test(m[0]), '画面高さと位置から下部までの高さを出す');
});

test('描画（applyLaneVisibility）と画面リサイズで高さを測り直す', function () {
  var m = html.match(/function\s+applyLaneVisibility\s*\([\s\S]*?\n  \}/);
  assert.ok(m && /fitTimelineHeight_\(\)/.test(m[0]), 'applyLaneVisibility から呼ぶ');
  assert.ok(/addEventListener\(\s*['"]resize['"]\s*,\s*fitTimelineHeight_\s*\)/.test(html), 'resize で測り直す');
});

console.log('\nT1-C：描画ロジック（アダプタ層）を壊していない');

test('インライン script が今も読み込め、純関数がそのまま export される', function () {
  var m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
  assert.ok(m, 'インライン script');
  var mod = { exports: {} };
  new Function('module', 'OperatorBoard', m[1])(mod, require('./_webroot').webRequire('operator-board.js'));   // document/window 無しでも boot しない（guard 済み）
  var A = mod.exports;
  // T1 で触っていない代表的な純関数が健在なこと（描画の土台が壊れていない）
  ['buildVehicleTimeline_', 'boardFromReal_', 'classifyMovementKind_', 'anchorAfterItem_'].forEach(function (fn) {
    assert.strictEqual(typeof A[fn], 'function', fn + ' が export されている');
  });
});

console.log('\n' + passed + ' 件 OK');
