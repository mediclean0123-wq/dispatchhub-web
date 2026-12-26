'use strict';

/**
 * 見た目のコンパクト化（operator-ui-compact）の契約。見た目だけの変更なので、
 * 「名前を … で切らない」「飾りを外す」「触ったカード文字は 12px 以上（base 15px の 0.8rem）」
 * を実ファイルで確かめる。ロジックは変えていない（純関数は既存テストで担保）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('operator.html'), 'utf8');
const htmlBoard = html + '\n/*--- operator-board.js（②は共通モジュールへ移設・段階3）---*/\n' + fs.readFileSync(require('./_webroot').webPath('operator-board.js'), 'utf8');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function ruleBody(selectorSrc) {
  var m = html.match(new RegExp(selectorSrc + '\\s*\\{([^}]*)\\}'));
  assert.ok(m, 'CSS 規則が見つからない: ' + selectorSrc);
  return m[1];
}

console.log('\n名前を … で切らない（2行まで折り返し）');
test('.tl-route-line（出発→到着）は nowrap/ellipsis をやめ、2行クランプで折り返す', function () {
  var body = ruleBody('\\.tl-route-line');
  assert.ok(!/white-space:\s*nowrap/.test(body), 'nowrap をやめる');
  assert.ok(!/text-overflow:\s*ellipsis/.test(body), '… 省略をやめる');
  assert.ok(/-webkit-line-clamp:\s*2/.test(body), '最大2行');
});
test('2段構成：1段目＝番号＋清掃員名＋×、2段目＝移動を2行（上=出発地／下=到着先）', function () {
  // レッグ行は head（番号・清掃員・×）と tl-route-line を別の段で出す。
  // 2段目はさらに2行：上＝移動前（出発地）、下＝移動後（到着先・先頭に小さく →）。
  assert.ok(/head\.appendChild\(num\)/.test(htmlBoard), '1段目に番号バッジ');
  assert.ok(/cl\.className = 'tl-cleaner'/.test(htmlBoard), '1段目に清掃員名');
  assert.ok(/del\.className = 'tl-remove'/.test(htmlBoard) && /head\.appendChild\(del\)/.test(htmlBoard), '1段目の右端に×');
  assert.ok(/line2\.className = 'tl-route-line tl-route-2'/.test(htmlBoard), '2段目は2行表示（tl-route-2）');
  assert.ok(/class="tl-route-from"/.test(htmlBoard), '上の行＝出発地');
  assert.ok(/class="tl-route-to"/.test(htmlBoard) && /tl-arrow">→/.test(htmlBoard), '下の行＝到着先（先頭に →）');
  assert.ok(/\.tl-item\s*\{[^}]*flex-direction:\s*column/.test(htmlBoard), 'カードは縦2段');
});
test('清掃員レーンの物件名「物件〔…〕」の飾りを外して物件名だけにする', function () {
  assert.ok(html.indexOf("'物件〔' + esc(a.propertyName") < 0, '飾りが残っている');
  // 物件名は（表示用に短くした）propShort を casg-prop の左（casg-prop-main）に出す。元名は title で保つ。
  // 同日イン/インなしバッジを右寄せにするため、物件名は casg-prop-main に包んだ（飾りは付けない）。
  assert.ok(/class="casg-prop"' \+ propTitle \+ '><span class="casg-prop-main">' \+ esc\(propShort\)/.test(html), '物件名（短縮）だけを出す');
  assert.ok(/var propShort = shortPropName_\(a\.propertyName\)/.test(html), '元名を短縮して表示する');
});

console.log('\n触ったカード文字の最小サイズ（読める大きさを保つ・5段階トークン）');
// 見た目の一新 v2：font-size は共通トークン（--fs-*）の5段階のみを使う（直値 rem をやめた）。
// ここでは「読める最小の大きさ（px）」を保っていることをトークン→px で確かめる。
//  密度アップ（operator-density）で小さくした「清掃員名」「出発→到着/動き本文」は約11.5px（--fs-xs=12px）以上、
//  それ以外は約12.8px（元 0.8rem）以上。
var FS_PX = { '--fs-xs': 12, '--fs-sm': 13, '--fs': 15, '--fs-lg': 17, '--fs-xl': 20 };
[['\\.tl-cleaner', '清掃員名', 11.5], ['\\.tl-route-line', '出発→到着/動き本文', 11.5],
 ['\\.tl-wait', '待機チップ', 12.8], ['\\.casg-prop', '清掃員レーンの物件名', 12.8], ['\\.pool-route', '候補の行き先', 12.8],
 ['\\.pool-owner', '今：担当', 12.8], ['\\.col-carry-btn, \\.col-add-btn', '乗せる人/＋候補ボタン', 12.8]
].forEach(function (pair) {
  var floorPx = pair[2];
  test(pair[1] + ' の font-size は共通トークン（約 ' + floorPx + 'px 以上）', function () {
    var body = ruleBody(pair[0]);
    var mm = body.match(/font-size:\s*var\((--fs[a-z-]*)\)/);
    assert.ok(mm, 'font-size に共通トークン（--fs-*）を使う: ' + pair[0]);
    var px = FS_PX[mm[1]];
    assert.ok(px != null, '5段階トークンのいずれか: ' + mm[1]);
    assert.ok(px >= floorPx, pair[1] + ' は約 ' + floorPx + 'px 以上（実際 ' + px + 'px＝' + mm[1] + '）');
  });
});

console.log('\n清掃員レーンは1行・電話指示ボタンは廃止・下の余白は詰める');
test('.casg は横並び（1物件1行）・担当と▲▼を横に', function () {
  assert.ok(/\.casg-body\s*\{[^}]*display:\s*flex/.test(html), 'casg-body を横並びに');
  assert.ok(/\.casg-actions\s*\{[^}]*flex-direction:\s*row/.test(html), '▲▼ を横並びに');
});
test('紫の「電話指示」ボタンを削除（要素・CSS・クリック処理が無い）', function () {
  assert.ok(html.indexOf('id="btn-phone"') < 0, 'btn-phone 要素が残っている');
  assert.ok(html.indexOf(".btn-phone {") < 0 && html.indexOf('.btn-phone{') < 0, '.btn-phone の CSS が残っている');
  assert.ok(html.indexOf("$('btn-phone')") < 0, 'btn-phone のクリック処理が残っている');
});
test('動きの編集に使う openMovementSheet は残す（タイムラインの動きタップで使う）', function () {
  assert.ok(/function openMovementSheet\(/.test(htmlBoard), 'openMovementSheet を残す');
  assert.ok(/openMovementSheet\(\{\s*index:/.test(htmlBoard), '既存の動きの編集から呼ばれている');
});
test('下の余白を詰める（body の padding-bottom を 5.5rem から縮める）', function () {
  assert.ok(html.indexOf('padding-bottom: 5.5rem') < 0, '5.5rem の下余白が残っている');
});
test('「＋候補」内の「そのほかの追加（リネン搬入・倉庫に戻る）」は残す', function () {
  assert.ok(htmlBoard.indexOf('そのほかの追加') >= 0 && htmlBoard.indexOf('id="pick-supply"') >= 0 && htmlBoard.indexOf('id="pick-return"') >= 0, 'リネン搬入・倉庫に戻るは残す');
});

console.log('\nインライン script が今も読み込める（ロジック不変）');
test('純関数モジュールがそのまま export される', function () {
  var m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
  var mod = { exports: {} };
  new Function('module', 'OperatorBoard', m[1])(mod, require('./_webroot').webRequire('operator-board.js'));
  ['buildVehicleTimeline_', 'buildBatchPayload_', 'buildMovePool_'].forEach(function (fn) {
    assert.strictEqual(typeof mod.exports[fn], 'function', fn);
  });
});

console.log('\n' + passed + ' 件 OK');
